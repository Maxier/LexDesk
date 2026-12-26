package lexdesk;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.xml.sax.SAXException;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import javax.xml.transform.TransformerException;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import java.io.*;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;

/** Store the approved original, its number and the workflow projection in one transaction. */
final class OfficeLetter {
    private static final String DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final String WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static final Pattern FIELD = Pattern.compile("\\{\\{(\\w+)}}");
    private record Letterhead(String name, String address, String prefix, byte[] template) {}

    static void generate(JdbcTemplate db, Object firm, ObjectNode row, ObjectNode data, ObjectNode approved, LocalDate day) {
        String mode = approved.path("documentMode").asText("");
        String format = approved.path("letterFormat").asText("");
        boolean legacy = mode.isBlank() && format.isBlank() && approved.path("materials").asText("").isBlank();
        if ((!legacy && !"模板生成".equals(mode)) ||
                !data.path("letterNo").asText("").isBlank() || !data.path("materials").asText("").isBlank()) return;
        if (format.isBlank()) {
            generateOrdinary(db,firm,row,data,approved,day);
            return;
        }
        if (approved.path("letterBody").asText("").isBlank()) return;
        String template = switch (format) {
            case "民事一般格式" -> "civil";
            case "刑事一般格式" -> "criminal";
            case "法律帮助固定格式" -> "aid";
            default -> throw new IllegalArgumentException("未知公函格式");
        };
        // Read all settings at one point in time. Subsequent changes must not rebrand issued letters.
        Letterhead head = db.queryForObject("""
            select f.name, coalesce(f.profile->>'address',''),
                   coalesce(nullif(trim(f.profile->>'numberPrefix'),''),'律'), t.content
            from law_firm f left join oa_letter_template t on t.firm_id=f.id and t.template=?
            where f.id=?
            """, (rs, i) -> new Letterhead(rs.getString(1),rs.getString(2),rs.getString(3),rs.getBytes(4)), template,firm);
        requireName(head.name());
        String series = template.equals("civil") ? "民" : "刑";
        String prefix = head.prefix() + series + "字（" + day.getYear() + "）第";
        String number;
        do {
            Long serial = db.queryForObject("""
                insert into oa_number_series(firm_id,category,number_year,last_number) values(?,?,?,1)
                on conflict(firm_id,category,number_year) do update set last_number=oa_number_series.last_number+1
                returning last_number
                """, Long.class, firm, "letter:"+series, day.getYear());
            number = prefix + String.format(Locale.ROOT,"%03d",serial) + "号";
        } while (Boolean.TRUE.equals(db.queryForObject("""
            select exists(select from oa_letter_request where firm_id=? and coalesce(extra_fields->>'letterNo',"issuedNo")=?)
            """, Boolean.class, firm, number)));

        byte[] contents = render(template, head.template(), Map.of("firmName",head.name(), "address",head.address(),
                "number",number, "recipient",approved.path("recipient").asText(),
                "body",approved.path("letterBody").asText(), "date",day.format(DateTimeFormatter.ofPattern("yyyy年M月d日")),
                "phone",approved.path("lawyerPhone").asText(), "phone2",approved.path("secondPhone").asText("").trim()));
        attach(db,firm,row,data,number + "-" + format + ".docx",contents);
        data.put("letterNo",number).put("letterDate",day.toString())
                .put("letterFirmName",head.name()).put("letterAddress",head.address())
                .put("letterTemplateCustom",head.template() == null ? "" : "1");
    }

    private static boolean missingName(String name) {
        return name == null || name.isBlank() || "律所".equals(name.strip());
    }

    private static void requireName(String name) {
        if (missingName(name)) throw new IntakeService.BusinessError("请管理员先在「系统设置 → 律所基础信息」填写律所全称，再审批开函");
    }

    // Ordinary letters use the approved text rule and receive their own number at registration.
    private static void generateOrdinary(JdbcTemplate db, Object firm, ObjectNode row, ObjectNode data, ObjectNode approved, LocalDate day) {
        String name = approved.path("letterFirmName").asText("");
        if (missingName(name)) name = db.queryForObject("select name from law_firm where id=?",String.class,firm);
        requireName(name);
        String type = approved.path("type").asText("");
        String body = approved.path("template").asText("");
        if (!approved.hasNonNull("template")) {
            // Older mobile applications had neither a Word attachment nor a frozen template.
            String alias = switch (type) {
                case "会见函" -> "刑事会见函";
                case "案件公函" -> "代理公函";
                default -> type;
            };
            var rules = db.queryForList("""
                select body->'data'->>'value' from oa_workspace_record where firm_id=? and body->>'kind'='rules'
                and body->'data'->>'type'='文书模板' and body->>'status' in ('已生效','历史版本')
                and coalesce(body->'data'->>'applies','') in (?,?,'','全所') and body->'data'->>'effective'<=?
                order by case body->'data'->>'applies' when ? then 2 when ? then 1 else 0 end desc,
                (body->'data'->>'version')::integer desc limit 1
                """,String.class,firm,type,alias,day.toString(),type,alias);
            if (!rules.isEmpty()) body = Objects.toString(rules.get(0),"");
        }
        if (body.isBlank()) body = "本所就下列事项向贵单位致函。";
        String file = type.replaceAll("[^\\p{L}\\p{N}]","");
        attach(db,firm,row,data,(file.isEmpty() || file.length()>80 ? "函件" : file)+".docx",
                OrdinaryLetter.render(name,body,approved));
        data.put("documentMode","模板生成").put("letterFirmName",name).put("template",body).put("letterDate",day.toString());
    }

    private static void attach(JdbcTemplate db, Object firm, ObjectNode row, ObjectNode data, String name, byte[] contents) {
        UUID id = UUID.randomUUID();
        db.update("insert into oa_attachment(id,firm_id,owner_id,filename,media_type,contents) values(?,?,?,?,?,?)",
                id,firm,UUID.fromString(row.path("owner").asText()),name,DOCX,contents);
        data.put("materials",name+"~"+id);
    }

    static byte[] render(String template, byte[] custom, Map<String,String> fields) {
        var bytes = new ByteArrayOutputStream();
        InputStream input = custom == null ? OfficeLetter.class.getResourceAsStream("/letters/"+template+".docx")
                : new ByteArrayInputStream(custom);
        try (var source = new ZipInputStream(Objects.requireNonNull(input));
             var output = new ZipOutputStream(bytes)) {
            boolean filled = false;
            int remaining = 32 * 1024 * 1024, entries = 0;
            byte[] buffer = new byte[8192];
            for (ZipEntry entry; (entry=source.getNextEntry())!=null;) {
                boolean document = "word/document.xml".equals(entry.getName());
                if (++entries > 512) throw new IOException("公函模板文件过多");
                output.putNextEntry(new ZipEntry(entry.getName()));
                if (document) {
                    int limit = Math.min(remaining, 4 * 1024 * 1024);
                    byte[] content = source.readNBytes(limit + 1);
                    if (content.length > limit) throw new IOException("公函模板正文过大");
                    remaining -= content.length;
                    fillDocument(content, fields, output);
                    filled = true;
                } else {
                    // Stream static resources such as letterhead images.
                    for (int n; (n=source.read(buffer))!=-1;) {
                        remaining -= n;
                        if (remaining < 0) throw new IOException("公函模板解压后过大");
                        output.write(buffer,0,n);
                    }
                }
                output.closeEntry();
            }
            if (!filled) throw new IOException("公函模板缺少正文");
        } catch (IOException e) {
            throw new UncheckedIOException("生成公函失败",e);
        }
        return bytes.toByteArray();
    }

    private static void fillDocument(byte[] xml, Map<String,String> fields, OutputStream output) throws IOException {
        try {
            var factory = DocumentBuilderFactory.newDefaultNSInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setAttribute("jdk.xml.maxElementDepth", 128);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var doc = factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml));
            // Group by nearest paragraph, including table cells and nested text boxes.
            var paragraphs = new LinkedHashMap<Element,List<Element>>();
            var nodes = doc.getElementsByTagNameNS(WORD,"t");
            for (int i=0, count=nodes.getLength(); i<count; i++) {
                var text = (Element) nodes.item(i);
                for (Node n=text.getParentNode(); n!=null; n=n.getParentNode()) {
                    if ("p".equals(n.getLocalName()) && WORD.equals(n.getNamespaceURI())) {
                        paragraphs.computeIfAbsent((Element)n, k -> new ArrayList<>()).add(text);
                        break;
                    }
                }
            }
            int replacements = 0;
            for (var p : paragraphs.entrySet())
                replacements = fillParagraph(p.getKey(),p.getValue(),fields,replacements);
            var writer = TransformerFactory.newDefaultInstance();
            writer.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            writer.setAttribute(XMLConstants.ACCESS_EXTERNAL_STYLESHEET, "");
            writer.newTransformer().transform(new DOMSource(doc),new StreamResult(output));
        } catch (SAXException | ParserConfigurationException | TransformerException e) {
            throw new IOException("公函模板正文无效",e);
        }
    }

    // Word may split one marker across several formatted runs. Insert its value at the opening
    // braces and leave the text before and after it in the original runs, including their styles.
    private static int fillParagraph(Element paragraph, List<Element> runs, Map<String,String> fields, int replacements) {
        var text = new StringBuilder();
        for (var run : runs) text.append(run.getTextContent());
        Matcher match = FIELD.matcher(text);
        boolean more = match.find();
        if (!more) return replacements;
        boolean emptyOptional = true;
        int offset = 0, cursor = 0;
        for (var run : runs) {
            offset += run.getTextContent().length();
            var result = new StringBuilder();
            while (more && match.start() < offset) {
                if (++replacements > 256) throw new IllegalArgumentException("公函模板字段过多");
                String key = match.group(1), value = fields.get(key);
                if (value == null) throw new IllegalArgumentException("未知公函字段：" + key);
                if (!value.isBlank() || !(key.equals("address") || key.equals("phone2"))) emptyOptional = false;
                result.append(text,cursor,match.start()).append(value);
                cursor = match.end();
                more = match.find();
            }
            if (cursor < offset) {
                result.append(text,cursor,offset);
                cursor = offset;
            }
            run.setTextContent(result.toString());
        }
        if (emptyOptional) {
            Node parent = paragraph.getParentNode();
            // Word requires a paragraph in every table cell.
            if ("tc".equals(parent.getLocalName())) runs.forEach(run -> run.setTextContent(""));
            else parent.removeChild(paragraph);
        }
        return replacements;
    }
}
