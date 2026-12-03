using System.Globalization;
using System.IO.Compression;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using LexDesk.Common;
using LexDesk.Contracts.Business;

namespace LexDesk.Services.Business;

internal static partial class LedgerWorkbook
{
    private static readonly string[] Headers = ["类型", "原台账编号", "记录名称", "金额（元）", "关联案件编号", "备注", "原账金额（元）"];
    private static readonly string[] EntryTypes = ["案件", "合同", "公函", "押金期初", "档案"];

    public static byte[] Template()
    {
        using var workbook = new XLWorkbook();
        var sheet = workbook.AddWorksheet("历史台账");
        for (int i = 0; i < Headers.Length; i++) sheet.Cell(1, i + 1).Value = Headers[i];
        var header = sheet.Range("A1:G1");
        header.Style.Fill.BackgroundColor = XLColor.FromHtml("#1677FF");
        header.Style.Font.FontColor = XLColor.White;
        header.Style.Font.Bold = true;
        sheet.SheetView.FreezeRows(1);
        sheet.Columns(1, Headers.Length).Width = 22;
        sheet.Column(3).Width = 36;
        sheet.Column(2).Style.NumberFormat.Format = "@";
        sheet.Column(5).Style.NumberFormat.Format = "@";
        sheet.Range("A2:A501").CreateDataValidation().List("\"" + string.Join(",", EntryTypes) + "\"");
        using var output = new MemoryStream();
        workbook.SaveAs(output);
        return output.ToArray();
    }

    [GeneratedRegex(@"^\d{1,12}(?:\.\d{1,2})?$", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex Money();

    private static ApplicationFault Invalid(string message) => new(FaultKind.InvalidInput, message);

    public static List<ImportRow> Read(Stream input, HashSet<string> occupied, Dictionary<string, string> cases)
    {
        try
        {
            using (var zip = new ZipArchive(input, ZipArchiveMode.Read, leaveOpen: true))
            {
                if (zip.Entries.Count > 300 || zip.Entries.Sum(e => e.Length) > 16_000_000 ||
                    zip.GetEntry("xl/workbook.xml") is null ||
                    zip.Entries.Any(e => e.FullName.EndsWith("vbaProject.bin", StringComparison.OrdinalIgnoreCase)))
                    throw Invalid("请使用普通 .xlsx 工作簿，解压后大小须在 16 MB 以内");
            }
            input.Position = 0;
            using var workbook = new XLWorkbook(input);
            if (workbook.Worksheets.Count != 1) throw Invalid("请使用模板，仅保留一张台账工作表");
            var sheet = workbook.Worksheet(1);
            for (int i = 0; i < Headers.Length; i++)
            {
                var cell = sheet.Cell(1, i + 1);
                if (cell.HasFormula || cell.GetString().Trim() != Headers[i])
                    throw Invalid($"第 {i + 1} 列表头应为“{Headers[i]}”，请使用下载的模板");
            }
            if ((sheet.LastColumnUsed()?.ColumnNumber() ?? 0) > Headers.Length)
                throw Invalid("表格含有多余数据列，请按模板导入");
            if ((sheet.LastRowUsed()?.RowNumber() ?? 0) > 501)
                throw Invalid("单次最多 500 行，请分批导入");
            var rows = new List<ImportRow>();
            foreach (var row in sheet.RowsUsed().Where(r => r.RowNumber() > 1))
            {
                List<string> errors = [];
                string Cell(int i)
                {
                    var c = row.Cell(i);
                    if (c.HasFormula || c.DataType is XLDataType.Error or XLDataType.Boolean or XLDataType.DateTime or XLDataType.TimeSpan)
                    {
                        errors.Add(Headers[i - 1] + "须填写文本或数值，公式请粘贴为值");
                        return "";
                    }
                    var value = (c.DataType == XLDataType.Number
                        ? (i is 4 or 7 ? c.GetDouble().ToString("G15", CultureInfo.InvariantCulture) : c.GetFormattedString(CultureInfo.InvariantCulture))
                        : c.GetString()).Trim();
                    if (value.Length > 2000) { errors.Add(Headers[i - 1] + "超过 2000 字"); return value[..2000]; }
                    return value;
                }
                string type = Cell(1), original = Cell(2), title = Cell(3), amount = Cell(4), reference = Cell(5), note = Cell(6);
                string expected = Cell(7);
                if (errors.Count == 0 && string.Concat(type, original, title, amount, reference, note, expected).Length == 0) continue;
                if (!EntryTypes.Contains(type)) errors.Add("类型须为案件、合同、公函、押金期初或档案");
                if (string.IsNullOrEmpty(original)) errors.Add("缺少原台账编号");
                else if (!occupied.Add(type + "\t" + original)) errors.Add("同类型的原编号已存在于本文件或台账");
                if (string.IsNullOrEmpty(title)) errors.Add("缺少记录名称");
                var financial = type is "合同" or "押金期初";
                if (!financial && amount == "") amount = "0";
                if (!Money().IsMatch(amount) || !decimal.TryParse(amount, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var money))
                    errors.Add("金额须为非负数，整数最多 12 位，小数最多两位");
                else if (type == "合同" && money == 0) errors.Add("合同金额须大于零");
                if (expected != "")
                {
                    if (!Money().IsMatch(expected) || !decimal.TryParse(expected, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var originalAmount))
                        errors.Add("原账金额格式无效");
                    else if (decimal.TryParse(amount, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var current) && originalAmount != current)
                        errors.Add($"与原账相差 {current - originalAmount:0.00} 元");
                }
                cases.TryGetValue(reference, out var caseId);
                if ((reference != "" || financial) && caseId is null) errors.Add("请填写有权查看的已立案案件编号");
                rows.Add(new(row.RowNumber(), type, original, title, amount, reference, caseId, note, string.Join("；", errors), expected));
            }
            if (rows.Count == 0) throw Invalid("工作表没有数据，请从第 2 行开始填写");
            return rows;
        }
        catch (Exception ex) when (ex is not (ApplicationFault or OperationCanceledException or OutOfMemoryException))
        {
            throw Invalid("工作簿无法读取，请检查文件是否损坏、加密或格式错误");
        }
    }
}
