import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculators } from '../apps/web/src/tools/calculators.ts'

const amounts = (key, input) => calculators[key].run(input).map((line) => line.amount)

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
