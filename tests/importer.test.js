const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const vm = require('node:vm')
const { createStudentAppClient } = require('../importers/studentAppClient')

test('the course importer saves OIT distributions without a registrar token or reserved seats', async () => {
  const saved = []
  const feed = { term: [{ code: '1274', cal_name: 'Spring 2027', subjects: [{ code: 'DAN', courses: [{
    course_id: '001', catalog_number: '213', title: 'Dance', detail: { description: 'Movement' }
  }] }] }] }
  await new Promise((resolve, reject) => {
    const stubs = {
      dotenv: { config () {} },
      mongoose: { connection: { close: async () => {} } },
      '../controllers/database.js': {},
      '../models/semester.js': { findOneAndUpdate: async () => ({ _id: 1274 }) },
      '../models/course.js': { createCourse: async (_, __, course) => { saved.push(course) } },
      './studentAppClient': { createStudentAppClient: options => createStudentAppClient({ ...options, consumerKey: 'test', consumerSecret: 'test' }) },
      child_process: { spawn () {
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        queueMicrotask(() => {
          child.stdout.emit('data', Buffer.from(JSON.stringify(feed)))
          child.stdout.emit('end')
        })
        return child
      } }
    }
    vm.runInNewContext(fs.readFileSync(require.resolve('../importers/importBasicCourseDetails'), 'utf8'), {
      require: name => name in stubs ? stubs[name] : require(name),
      process: { env: { CONSUMER_KEY: 'test', CONSUMER_SECRET: 'test' }, argv: ['node', 'importer'], exit: code => code ? reject(new Error('Importer failed')) : resolve() },
      console: { log () {}, warn () {} },
      Buffer, setTimeout,
      fetch: async url => {
        assert.ok(String(url).includes('api.princeton.edu'))
        if (String(url).endsWith('/token')) return Response.json({ access_token: 'test' })
        assert.ok(String(url).includes('/student-app/'))
        return Response.json({ course_details: { course_detail: { distribution_area_short: 'LA', grading_basis: 'FUL' } } })
      }
    })
  })
  assert.equal(saved.length, 1)
  assert.equal(saved[0].distribution_area, 'LA')
  assert.equal(saved[0].pdf.permitted, true)
})
