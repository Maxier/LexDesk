import { strToU8, zipSync } from 'fflate'
import type { Data } from '../domain/catalog'

export function letterDocument(d: Data, body: string, firm: string, criminal: boolean): File {
  const escape=(value:string)=>value.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]!))
  const parties=criminal ? [['犯罪嫌疑人／被告人',d.suspect],['委托人',d.principal]] :
    [['原告',d.plaintiff],['被告',d.defendingParty],['代理方',d.representedParty]]
  const lines=[firm,d.type,d.recipient+'：',...body.split(/\r?\n/),'事项　'+d.title,'当事人　'+d.party,
    ...[...parties,['案由',d.cause]].filter(([,v])=>v).map(([k,v])=>k+'　'+v)]
  const paragraphs=lines.filter(Boolean).map(line=>'<w:p><w:r><w:t xml:space="preserve">'+escape(line)+'</w:t></w:r></w:p>').join('')
  const data=zipSync({
    '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels':strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paragraphs+'<w:sectPr/></w:body></w:document>'),
  })
  return new File([new Uint8Array(data).buffer],d.type+'.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})
}
