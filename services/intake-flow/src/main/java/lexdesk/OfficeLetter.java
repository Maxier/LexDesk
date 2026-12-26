package lexdesk;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;

/** Store the approved original, its number and the workflow projection in one transaction. */
final class OfficeLetter {
    private static final String DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final Pattern FIELD = Pattern.compile("\\{\\{(\\w+)}}");

    static void generate(JdbcTemplate db, Object firm, ObjectNode row, ObjectNode data, ObjectNode approved, LocalDate day) {
        if (!data.path("letterNo").asText("").isBlank() || approved.path("letterBody").asText("").isBlank()
                || !"模板生成".equals(approved.path("documentMode").asText())) return;
        String format = approved.path("letterFormat").asText();
        String template = switch (format) {
            case "民事一般格式" -> "civil";
            case "刑事一般格式" -> "criminal";
            case "法律帮助固定格式" -> "aid";
            default -> throw new IllegalArgumentException("未知公函格式");
        };
        String series = template.equals("civil") ? "民" : "刑";
        String prefix = "鄂三立律" + series + "字（" + day.getYear() + "）第";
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

        byte[] contents = render(template, Map.of("number",number, "recipient",approved.path("recipient").asText(),
                "body",approved.path("letterBody").asText(), "date",day.format(DateTimeFormatter.ofPattern("yyyy年M月d日")),
                "phone",approved.path("lawyerPhone").asText(), "phone2",approved.path("secondPhone").asText("").trim()));
        UUID id = UUID.randomUUID();
        String name = number + "-" + format + ".docx";
        db.update("insert into oa_attachment(id,firm_id,owner_id,filename,media_type,contents) values(?,?,?,?,?,?)",
                id,firm,UUID.fromString(row.path("owner").asText()),name,DOCX,contents);
        data.put("letterNo",number).put("letterDate",day.toString()).put("materials",name+"~"+id);
    }

    private static byte[] render(String template, Map<String,String> fields) {
        var bytes = new ByteArrayOutputStream();
        try (var source = new ZipInputStream(Objects.requireNonNull(OfficeLetter.class.getResourceAsStream("/letters/"+template+".docx")));
             var output = new ZipOutputStream(bytes)) {
            boolean filled = false;
            for (ZipEntry entry; (entry=source.getNextEntry())!=null;) {
                output.putNextEntry(new ZipEntry(entry.getName()));
                if ("word/document.xml".equals(entry.getName())) {
                    String xml = new String(source.readAllBytes(),StandardCharsets.UTF_8);
                    int pos = xml.indexOf("{{phone2}}");
                    if (pos>=0 && fields.get("phone2").isEmpty()) {
                        int start = Math.max(xml.lastIndexOf("<w:p>",pos),xml.lastIndexOf("<w:p ",pos));
                        xml = xml.substring(0,start) + xml.substring(xml.indexOf("</w:p>",pos)+6);
                    }
                    String result = FIELD.matcher(xml).replaceAll(m -> Matcher.quoteReplacement(fields.get(m.group(1))
                            .replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")));
                    output.write(result.getBytes(StandardCharsets.UTF_8));
                    filled = true;
                } else source.transferTo(output);
                output.closeEntry();
            }
            if (!filled) throw new IOException("公函模板缺少正文");
        } catch (IOException e) {
            throw new UncheckedIOException("生成公函失败",e);
        }
        return bytes.toByteArray();
    }
}
