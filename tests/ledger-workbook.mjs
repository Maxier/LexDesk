import { spawnSync } from 'node:child_process'

// Fill the API's own XLSX template so tests exercise the same workbook users download.
export function fillWorkbook(template, rows) {
  const program = `
import sys,json,base64,zipfile,io,xml.etree.ElementTree as E
payload=json.load(sys.stdin)
ns='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
out=io.BytesIO()
with zipfile.ZipFile(io.BytesIO(base64.b64decode(payload['template']))) as src, zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as dst:
    for name in src.namelist():
        data=src.read(name)
        if name=='xl/worksheets/sheet1.xml':
            sheet=E.fromstring(data)
            cells=sheet.find(ns+'sheetData')
            for r,values in enumerate(payload['rows'],2):
                row=E.SubElement(cells,ns+'row',r=str(r))
                for c,v in enumerate(values):
                    if v is None: continue
                    addr=chr(65+c)+str(r)
                    if isinstance(v,dict):
                        cell=E.SubElement(row,ns+'c',r=addr)
                        E.SubElement(cell,ns+'f').text=v['formula']
                    elif isinstance(v,(float,int)):
                        cell=E.SubElement(row,ns+'c',r=addr)
                        E.SubElement(cell,ns+'v').text=str(v)
                    else:
                        cell=E.SubElement(row,ns+'c',r=addr,t='inlineStr')
                        E.SubElement(E.SubElement(cell,ns+'is'),ns+'t').text=v
            dim=sheet.find(ns+'dimension')
            if dim is not None: dim.set('ref','A1:G'+str(len(payload['rows'])+1))
            data=E.tostring(sheet,encoding='utf-8',xml_declaration=True)
        dst.writestr(name,data)
sys.stdout.buffer.write(out.getvalue())
`
  const result = spawnSync('python', ['-c', program], {
    input: Buffer.from(JSON.stringify({ template: Buffer.from(template).toString('base64'), rows }), 'utf8'),
    env: { ...process.env, PYTHONUTF8: '1' },
  })
  if (result.status !== 0) throw Error(result.stderr?.toString() || 'Unable to prepare test workbook')
  return result.stdout
}
