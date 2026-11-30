const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')

async function search (query, courses, semester = '1274') {
  let handler
  let limit
  const courseModel = { find (filter) {
    const rows = courses.filter(course =>
      (!filter.semester || course.semester === filter.semester) &&
      (!filter.distribution || filter.distribution.$in.some(re => re.test(course.distribution || '')))
    )
    const builder = {
      setOptions () { return this },
      limit (value) { limit = value; return this },
      maxTimeMS () { return this },
      exec: async () => (limit ? rows.slice(0, limit) : rows).map(course => ({ toObject: () => ({ ...course }) }))
    }
    return builder
  } }
  const models = {
    './models/course.js': courseModel,
    './models/department.js': { getAll: async () => [] },
    './models/instructor.js': {},
    './models/user.js': {},
    './controllers/courseClashDetector.js': {}
  }
  const requireMock = name => {
    assert.equal(name, 'express')
    return { Router: () => ({ use: (_, fn) => { handler = fn } }) }
  }
  requireMock.main = { require: name => models[name] }
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/endpoints/search'), 'utf8'), {
    require: requireMock, module: {}, process: { env: {} }, console
  })
  await Promise.resolve()
  return new Promise((resolve, reject) => {
    const res = new EventEmitter()
    res.set = () => res
    res.json = data => resolve({ data, limit })
    res.sendStatus = status => reject(new Error('Unexpected HTTP ' + status))
    handler({ params: { query }, query: { ...(semester ? { semester } : {}), sort: 'commonName', detectClashes: 'false' } }, res)
  })
}

function course (id, code, distribution) {
  return { _id: id, commonName: code, department: code.slice(0, 3), catalogNumber: code.slice(3), title: code, semester: 1274, distribution }
}

test('semester browsing returns courses beyond the old 150-course cutoff', async () => {
  const courses = Array.from({ length: 200 }, (_, i) => course(i, i < 150 ? 'DAN' + i : 'WRI' + i, 'LA'))
  const result = await search('*', courses)
  assert.equal(result.data.length, 200)
  assert.equal(result.data.at(-1).commonName, 'WRI199')
  assert.equal(result.limit, undefined)
})

test('distribution-only search returns every matching course, including those after Dance', async () => {
  const courses = Array.from({ length: 180 }, (_, i) => course(i, 'ART' + i, 'LA'))
  courses.push(course(180, 'WRI505', 'LA OR HA'), course(181, 'COS217', 'QCR'))
  const result = await search('la', courses)
  assert.equal(result.data.length, 181)
  assert.equal(result.data.at(-1).commonName, 'WRI505')
})

test('legacy distribution names remain searchable', async () => {
  const result = await search('QCR', [course(1, 'COS217', 'QR')])
  assert.equal(result.data.length, 1)
})

test('unscoped searches retain a database limit', async () => {
  const result = await search('*', Array.from({ length: 200 }, (_, i) => course(i, 'DAN' + i, 'LA')), null)
  assert.equal(result.limit, 150)
  assert.equal(result.data.length, 150)
})
