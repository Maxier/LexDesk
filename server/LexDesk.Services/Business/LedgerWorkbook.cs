using System.Globalization;
using System.IO.Compression;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using LexDesk.Common;
using LexDesk.Contracts.Business;

namespace LexDesk.Services.Business;

internal static partial class LedgerWorkbook
{
    private static readonly string[] Headers = ["类型", "原台账编号", "记录名称", "金额（元）", "关联案件编号", "备注", "原账金额（元）", "合同类别", "用印去向"];
    private static readonly string[] CaseHeaders = ["原案号", "案件名称", "案件类型", "委托方", "对方当事人", "原受案日期", "备注", "案件状态",
        "承办律师账号", "所属办案团队", "保密级别"];
    private static readonly string[] CaseTypes = ["民事", "刑事", "行政", "非诉", "顾问"];
    private static readonly string[] CaseStates = ["办理中", "待归档", "已归档"];
    private static readonly string[] EntryTypes = ["案件", "合同", "用印", "公函", "押金期初", "档案"];

    public static byte[] Template(bool casesOnly)
    {
        using var workbook = new XLWorkbook();
        var sheet = workbook.AddWorksheet(casesOnly ? "历史案件" : "历史台账");
        var headers = casesOnly ? CaseHeaders : Headers;
        for (int i = 0; i < headers.Length; i++) sheet.Cell(1, i + 1).Value = headers[i];
        var header = sheet.Range(1,1,1,headers.Length);
        header.Style.Fill.BackgroundColor = XLColor.FromHtml("#1677FF");
        header.Style.Font.FontColor = XLColor.White;
        header.Style.Font.Bold = true;
        sheet.SheetView.FreezeRows(1);
        sheet.Columns(1, headers.Length).Width = 22;
        sheet.Column(casesOnly ? 2 : 3).Width = 36;
        sheet.Column(casesOnly ? 1 : 2).Style.NumberFormat.Format = "@";
        if (casesOnly)
        {
            sheet.Column(6).Style.DateFormat.Format = "yyyy-mm-dd";
            sheet.Range("H2:H501").CreateDataValidation().List("\"" + string.Join(",", CaseStates) + "\"");
            sheet.Range("K2:K501").CreateDataValidation().List("\"普通,密案\"");
        }
        else {
            sheet.Column(5).Style.NumberFormat.Format = "@";
            sheet.Range("H2:H501").CreateDataValidation().List("\"" + string.Join(",",CaseTypes) + "\"");
        }
        sheet.Range(casesOnly ? "C2:C501" : "A2:A501").CreateDataValidation().List("\"" + string.Join(",", casesOnly ? CaseTypes : EntryTypes) + "\"");
        using var output = new MemoryStream();
        workbook.SaveAs(output);
        return output.ToArray();
    }

    [GeneratedRegex(@"^\d{1,12}(?:\.\d{1,2})?$", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex Money();

    private static ApplicationFault Invalid(string message) => new(FaultKind.InvalidInput, message);

    public static List<ImportRow> Read(Stream input, HashSet<string> occupied, Dictionary<string, string> cases, bool casesOnly,
        Dictionary<string,string>? lawyers, Dictionary<string,string>? teams)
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
            var headers = casesOnly ? CaseHeaders : Headers;
            for (int i = 0; i < headers.Length; i++)
            {
                var cell = sheet.Cell(1, i + 1);
                if (!casesOnly && i>=7 && cell.IsEmpty()) continue; // Older seven-column templates.
                if (cell.HasFormula || cell.GetString().Trim() != headers[i])
                    throw Invalid($"第 {i + 1} 列表头应为“{headers[i]}”，请使用下载的模板");
            }
            if ((sheet.LastColumnUsed()?.ColumnNumber() ?? 0) > headers.Length)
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
                    if (casesOnly && i == 6 && !c.HasFormula && c.DataType == XLDataType.DateTime)
                        return c.GetDateTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    if (c.HasFormula || c.DataType is XLDataType.Error or XLDataType.Boolean or XLDataType.DateTime or XLDataType.TimeSpan)
                    {
                        errors.Add(headers[i - 1] + "须填写文本或数值，公式请粘贴为值");
                        return "";
                    }
                    var value = (c.DataType == XLDataType.Number
                        ? (!casesOnly && i is (4 or 7) ? c.GetDouble().ToString("G15", CultureInfo.InvariantCulture) : c.GetFormattedString(CultureInfo.InvariantCulture))
                        : c.GetString()).Trim();
                    if (value.Length > 2000) { errors.Add(headers[i - 1] + "超过 2000 字"); return value[..2000]; }
                    return value;
                }
                var cells = Enumerable.Range(1, headers.Length).Select(Cell).ToArray();
                if (errors.Count == 0 && cells.All(string.IsNullOrEmpty)) continue;
                Dictionary<string,string>? caseFields = null;
                if (casesOnly)
                {
                    if (!CaseTypes.Contains(cells[2])) errors.Add("请选择案件类型：" + string.Join("、",CaseTypes));
                    if (cells[3] == "") errors.Add("缺少委托方");
                    if (!DateOnly.TryParseExact(cells[5], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                        errors.Add("原受案日期须为有效日期，格式为 yyyy-MM-dd");
                    if (cells[7] != "" && !CaseStates.Contains(cells[7])) errors.Add("案件状态须为办理中、待归档或已归档");
                    caseFields = new() { ["caseType"] = cells[2], ["client"] = cells[3], ["opponent"] = cells[4],
                        ["originalDate"] = cells[5], ["caseState"] = cells[7], ["secret"] = cells[10] };
                    if (cells[8] != "")
                    {
                        if (lawyers!.TryGetValue(cells[8].ToLowerInvariant(),out var lawyer)) caseFields["lawyer"] = lawyer;
                        else errors.Add("承办律师账号不存在或已停用");
                    }
                    if (cells[9] != "")
                    {
                        if (teams!.TryGetValue(cells[9],out var team)) caseFields["team"] = team;
                        else errors.Add("办案团队不存在、已停用或无权导入");
                    }
                    if (cells[10] is not ("" or "普通" or "密案")) errors.Add("保密级别须为普通或密案");
                }
                string type = casesOnly ? "案件" : cells[0], original = cells[casesOnly ? 0 : 1], title = cells[casesOnly ? 1 : 2];
                string amount = casesOnly ? "0" : cells[3], reference = casesOnly ? "" : cells[4],
                    note = cells[casesOnly ? 6 : 5], expected = casesOnly ? "" : cells[6];
                if (!EntryTypes.Contains(type)) errors.Add("类型须为" + string.Join("、", EntryTypes));
                if (!casesOnly && type=="合同" && cells[7]!="") {
                    if (!CaseTypes.Contains(cells[7])) errors.Add("合同类别须为" + string.Join("、",CaseTypes));
                    caseFields = new() { ["caseType"]=cells[7] };
                }
                if (!casesOnly && type=="用印") caseFields = new(){ ["recipient"]=cells[8] };
                if (string.IsNullOrEmpty(original)) errors.Add("缺少原台账编号");
                else if (!occupied.Add((type is "案件" or "公函" or "档案" or "用印" ? "所内编号" : type) + "\t" + original))
                    errors.Add("原编号已存在于本文件或业务台账");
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
                rows.Add(new(row.RowNumber(), type, original, title, amount, reference, caseId, note, string.Join("；", errors), expected, CaseFields:caseFields));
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
