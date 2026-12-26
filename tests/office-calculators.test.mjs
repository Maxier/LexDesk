import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculatorRegion, calculators, firmCalculators } from '../apps/web/src/tools/calculators.ts'

const yichang = firmCalculators('yichang')
const amounts = (key, input) => yichang[key].run(input).map((line) => line.amount)

test('未设置、未知地区和指定通用仅提供通用计算项目', () => {
  const common = ['lawyer', 'court', 'loan']
  assert.deepEqual(Object.keys(calculators), common)
  for (const profile of [
    undefined,
    {},
    { city: '宜昌' },
    { province: '湖南省', city: '宜昌市' },
    { province: '湖北', city: '宜昌', calculatorRegion: 'general' },
    { province: '湖北', city: '宜昌', calculatorRegion: 'invalid' },
  ]) {
    assert.equal(calculatorRegion(profile), 'general')
    assert.deepEqual(Object.keys(firmCalculators(calculatorRegion(profile))), common)
  }
})

test('计算地区按省市自动匹配，也允许本所指定采用的内置标准', () => {
  assert.equal(calculatorRegion({ province: '湖北省', city: '宜昌市' }), 'yichang')
  assert.equal(calculatorRegion({ province: '湖北', city: ' 宜昌 ', calculatorRegion: 'auto' }), 'yichang')
  assert.equal(calculatorRegion({ province: '湖北', city: '武汉' }), 'hubei')
  assert.equal(calculatorRegion({ province: '湖北', city: '宜昌市', calculatorRegion: 'hubei' }), 'hubei')
  assert.equal(calculatorRegion({ calculatorRegion: 'yichang' }), 'yichang')
  assert.deepEqual(Object.keys(firmCalculators('hubei')), ['lawyer', 'court', 'injury', 'traffic', 'loan'])
  assert.deepEqual(Object.keys(yichang), ['lawyer', 'court', 'arbitration', 'injury', 'traffic', 'loan'])
})

test('非湖北律所使用自定义计算参数，不混入湖北年度基数、折算档次和宜昌案件处理费', () => {
  const custom = firmCalculators('general', {
    '工伤赔偿': [Array(10).fill(5), Array(6).fill(6), Array(6).fill(7)],
    '交通赔偿': [[2024, 50000]],
    '仲裁费': [[Infinity, 2]],
  })
  assert.doesNotMatch(JSON.stringify(custom), /湖北|宜昌|yichang|hubei|第三十九条/)
  const years = custom.traffic.fields.find(field => field.key === 'year')
  assert.deepEqual(years.options.map(option => option[0]), [2024])
  assert.equal(custom.traffic.run({ mode: 2, year: 2024, age: 80 })[0].amount, 250000)
  assert.deepEqual(custom.injury.run({ grade: 5, base: 8000, wage: 8000, separation: 1, exitBase: 1000, factor: 75 })
    .map(row => row.amount), [40000, 6000, 5250])
  assert.deepEqual(custom.arbitration.run({ mode: 0, amount: 11000, baseFee: 100, handling: 80 })
    .map(row => row.amount), [300, 80])
  assert.equal(firmCalculators('general', { '仲裁费': [] }).arbitration, undefined)
  assert.equal(firmCalculators('general', { '工伤赔偿': [] }).injury, undefined)
  assert.equal(firmCalculators('general', { '交通赔偿': [] }).traffic, undefined)
})

test('财产诉讼分档、依法减半、保全封顶', () => {
  for (const [amount, fee] of [
    [10000, 50],
    [100000, 2300],
    [200000, 4300],
    [20000000, 141800],
    [21000000, 146800],
  ])
    assert.deepEqual(amounts('court', { mode: 0, amount }), [fee])
  assert.deepEqual(amounts('court', { mode: 0, amount: 100000, half: 1 }), [1150])
  assert.deepEqual(amounts('court', { mode: 1, amount: 1000 }), [30])
  assert.deepEqual(amounts('court', { mode: 1, amount: 1500000 }), [5000])
})

test('宜昌仲裁受理费累计、处理费跳档、上限及程序选择', () => {
  for (const [amount, fees] of [
    [1000, [70, 500]],
    [50000, [2275, 500]],
    [100000, [4025, 500]],
    [200000, [6525, 1000]],
    [500000, [11025, 1102.5]],
    [1000000, [16025, 1602.5]],
    [100000000, [511025, 50000]],
  ])
    assert.deepEqual(amounts('arbitration', { mode: 0, amount }), fees)
  assert.deepEqual(amounts('arbitration', { mode: 0, amount: 50000, procedure: 1 }), [16025, 1602.5])
  assert.deepEqual(amounts('arbitration', { mode: 1 }), [0])
})

test('湖北工伤两种工资基数、离职资格和临退折算', () => {
  assert.deepEqual(amounts('injury', { grade: 1, base: 8000, wage: 26000 }), [648000])
  assert.deepEqual(
    amounts('injury', { grade: 10, base: 8000, exitBase: 9000, wage: 1000, separation: 1, factor: 10 }),
    [33600, 54000, 7200],
  )
  assert.deepEqual(amounts('injury', { grade: 5, base: 8000, wage: 8000, separation: 0 }), [144000])
})

test('交通损失分年度、年龄和伤残系数，贷款按天，律师费按合同', () => {
  assert.deepEqual(amounts('traffic', { mode: 1, age: 60, year: 2026, factor: 10 }), [98328])
  assert.deepEqual(amounts('traffic', { mode: 2, age: 61, year: 2025, medical: 100 }), [892753, 100])
  assert.deepEqual(amounts('traffic', { mode: 2, age: 80, year: 2026 }), [245820])
  assert.deepEqual(amounts('loan', { principal: 100000, rate: 3.65, days: 30, basis: 365 }), [300])
  assert.deepEqual(amounts('lawyer', { mode: 1, hours: 2.5, hourly: 800 }), [2000])
})
