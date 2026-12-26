export function sampleContract(pages = 2, pageBytes = 0) {
  const ids = Array.from({length:pages}, (_,i) => 3 + 2*i)
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + ids.map(id=>id+' 0 R').join(' ') + '] /Count ' + pages + ' >>']
  // Uncompressed page streams keep the archive fixture larger than the former upload limit.
  let stream = '0 0 m 100 100 l S\n'
  if (pageBytes) stream += '% scanned page\n'.repeat(Math.ceil(pageBytes / 15))
  for (const id of ids) objects.push(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents '+(id+1)+' 0 R >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream')

  let pdf = '%PDF-1.4\n'
  const positions = []
  for (const [i, object] of objects.entries()) {
    positions.push(pdf.length)
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'
  }
  const xref = pdf.length
  pdf += 'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n' + positions.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')
  return Buffer.from(pdf + 'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
}
