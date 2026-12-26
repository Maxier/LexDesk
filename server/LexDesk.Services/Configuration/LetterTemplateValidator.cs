using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using LexDesk.Common;

namespace LexDesk.Services.Configuration;

internal static class LetterTemplateValidator
{
    private static readonly XNamespace Word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static readonly string[] Required = ["firmName","number","recipient","body","date","phone"];
    private static ApplicationFault Invalid(string reason) => new(FaultKind.InvalidInput,reason);

    // Repackage the validated parts so Java reads the same entries and compression formats.
    public static byte[] Validate(byte[] bytes)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read);
            using var normalized = new MemoryStream();
            using var output = new ZipArchive(normalized,ZipArchiveMode.Create,leaveOpen:true);
            if (zip.Entries.Count > 512) throw Invalid("模板内文件过多。");
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var remaining = 32 * 1024 * 1024;
            XDocument? document = null;
            var validType = false;
            var validRoot = false;
            var buffer = new byte[16384];
            foreach (var entry in zip.Entries)
            {
                var path = entry.FullName;
                if (!paths.Add(path) || path.StartsWith('/') || path.Contains('\\') || path.Split('/').Contains("..") ||
                    path.Contains("vbaProject",StringComparison.OrdinalIgnoreCase) || path.StartsWith("word/embeddings/",StringComparison.OrdinalIgnoreCase))
                    throw Invalid("请上传不含宏或嵌入对象的 Word 模板。");
                bool body = path == "word/document.xml";
                bool inspect = body || path == "[Content_Types].xml" || path.EndsWith(".rels",StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("word/header") || path.StartsWith("word/footer");
                using var destination = output.CreateEntry(path,CompressionLevel.Optimal).Open();
                using var content = new MemoryStream();
                using var input = entry.Open();
                int read;
                while ((read = input.Read(buffer)) != 0)
                {
                    remaining -= read;
                    if (remaining < 0 || inspect && content.Length + read > 4 * 1024 * 1024)
                        throw Invalid("模板解压后不得超过 32 MB，正文不得超过 4 MB。");
                    destination.Write(buffer,0,read);
                    if (inspect) content.Write(buffer,0,read);
                }
                if (!inspect || path.EndsWith('/')) continue;
                content.Position = 0;
                using var reader = XmlReader.Create(content,new XmlReaderSettings { DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null });
                var part = XDocument.Load(reader,LoadOptions.PreserveWhitespace);
                if (body) document = part;
                else if (path == "[Content_Types].xml")
                {
                    validType = part.Descendants().Any(n => (string?)n.Attribute("PartName")=="/word/document.xml" &&
                        (string?)n.Attribute("ContentType")=="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml");
                }
                else if (path.EndsWith(".rels",StringComparison.OrdinalIgnoreCase))
                {
                    if (path == "_rels/.rels")
                    {
                        XNamespace rel = "http://schemas.openxmlformats.org/package/2006/relationships";
                        var roots = part.Root?.Elements(rel+"Relationship").Where(n =>
                            (string?)n.Attribute("Type")=="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument").ToArray();
                        validRoot = roots is { Length:1 } && (string?)roots[0].Attribute("Target") is "word/document.xml" or "/word/document.xml";
                    }
                    if (part.Descendants().Any(n => string.Equals((string?)n.Attribute("TargetMode"),"External",StringComparison.OrdinalIgnoreCase)))
                        throw Invalid("请移除公函模板中的外部链接。");
                }
                else if (part.Root?.Value.Contains("{{") == true) throw Invalid("请将占位符移至正文，页眉页脚仅支持固定内容。");
            }
            if (!validType || !validRoot || document?.Root?.Name != Word+"document" ||
                document.Root.Element(Word+"body") is not { } bodyNode)
                throw Invalid("请使用有效的 Word .docx 模板。");
            var missing = Required.ToHashSet();
            int count = 0;
            foreach (var node in document.Descendants())
            {
                if (node.Ancestors().Skip(127).Any()) throw Invalid("请简化模板结构。");
                if (node.Name != Word+"p" || !node.Ancestors().Contains(bodyNode)) continue;
                var text = string.Concat(node.Descendants(Word+"t")
                    .Where(t=>t.Ancestors(Word+"p").First()==node).Select(t=>t.Value));
                if ((text.Contains("{{address}}") || text.Contains("{{phone2}}")) &&
                    (text.IndexOf("{{",StringComparison.Ordinal) != text.LastIndexOf("{{",StringComparison.Ordinal) ||
                     node.Descendants().Any(n=>n.Name.Namespace==Word && n.Name.LocalName is "drawing" or "pict" or "sectPr" or "br")))
                    throw Invalid("送达地址与第二位律师电话须各自单独成段，不能与其他占位符、图片、分页符或换行符放在同一段。");
                var other = Regex.Replace(text,@"\{\{([^{}]*)\}\}", match =>
                {
                    var field = match.Groups[1].Value;
                    if (++count > 256) throw Invalid("模板占位符最多 256 个。");
                    if (!Required.Contains(field) && field is not ("address" or "phone2"))
                        throw Invalid("模板存在未支持的占位符，请核对名称及大小写。");
                    missing.Remove(field);
                    return "";
                });
                if (other.Contains("{{") || other.Contains("}}")) throw Invalid("模板占位符须在同一段内完整填写。");
            }
            if (missing.Count > 0) throw Invalid("正文缺少占位符 " + string.Join("、",missing.Select(k=>"{{"+k+"}}")));
            output.Dispose();
            return normalized.ToArray();
        }
        catch (Exception e) when (e is InvalidDataException or XmlException or IOException or NotSupportedException or ArgumentException)
        {
            throw Invalid("无法读取模板，请使用未加密、格式完整的 .docx 文件。");
        }
    }
}
