package lexdesk;

import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Word original for text-rule letters such as 会见函 and 律师函. */
final class OrdinaryLetter {
    private static final String TYPES = """
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>
        """;
    private static final String RELS = """
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
        </Relationships>
        """;

    static byte[] render(String firm, String body, ObjectNode approved) {
        var xml = new StringBuilder("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>");
        paragraph(xml,firm,true);
        paragraph(xml,approved.path("type").asText(),true);
        paragraph(xml,approved.path("recipient").asText().strip().replaceFirst("[：:]+$","")+"：",false);
        for (String line : body.split("\\R")) paragraph(xml,"　　"+line,false);
        paragraph(xml,"事项　"+approved.path("title").asText(),false);
        paragraph(xml,"当事人　"+approved.path("party").asText(),false);
        xml.append("""
            <w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
            <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
            </w:sectPr></w:body></w:document>
            """);
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            part(zip,"[Content_Types].xml",TYPES);
            part(zip,"_rels/.rels",RELS);
            part(zip,"word/document.xml",xml.toString());
        } catch (IOException e) {
            throw new UncheckedIOException("生成函件失败",e);
        }
        return bytes.toByteArray();
    }

    private static void part(ZipOutputStream zip, String name, String value) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(value.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    private static void paragraph(StringBuilder xml, String text, boolean heading) {
        xml.append("<w:p><w:pPr><w:spacing w:line=\"560\" w:lineRule=\"atLeast\"/>");
        if (heading) xml.append("<w:jc w:val=\"center\"/>");
        xml.append("</w:pPr><w:r><w:rPr><w:rFonts w:eastAsia=\"宋体\"/>")
            .append(heading ? "<w:b/><w:sz w:val=\"36\"/>" : "<w:sz w:val=\"28\"/>")
            .append("</w:rPr><w:t xml:space=\"preserve\">")
            .append(text.replaceAll("[\\p{Cc}\\uFFFE\\uFFFF]"," ").replace("&","&amp;").replace("<","&lt;").replace(">","&gt;"))
            .append("</w:t></w:r></w:p>");
    }
}
