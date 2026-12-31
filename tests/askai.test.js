const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')

process.env.MONGODB_URI = 'mongodb://unused'
process.env.SESSION_SECRET = 'x'.repeat(32)
process.env.ASK_GATEWAY_TOKEN = 'gateway-token'

let gateway, site, base
let status = 200
let received = []

const listen = app => new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)) })
const url = server => 'http://127.0.0.1:' + server.address().port

const ROUTES = [
  ['GET', '/quota'],
  ['GET', '/conversations'],
  ['GET', '/conversations/1/messages'],
  ['POST', '/stream']
]

function call (method, path, signedIn = true) {
  return fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(signedIn ? { 'x-test-user': 'student' } : {}) },
    // A student must not be able to name another one.
    body: method === 'POST' ? JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], netid: 'other' }) : undefined
  })
}

before(async () => {
  gateway = await listen(express().use(express.json()).use((req, res) => {
    received.push({ authorization: req.headers.authorization, netid: req.body.netid || req.query.netid })
    res.status(status).json(status === 200 ? [] : { detail: 'internal detail' })
  }))
  process.env.ASK_GATEWAY_URL = url(gateway)
  site = await listen(express().use(express.json()).use((req, res, next) => {
    if (req.headers['x-test-user']) res.locals.user = { _id: req.headers['x-test-user'] }
    next()
  }).use(require('../controllers/endpoints/askai')))
  base = url(site)
})

after(() => { gateway.close(); site.close() })

test('every gateway call carries the token and the signed-in student', async () => {
  received = []
  status = 200
  for (const [method, path] of ROUTES) assert.equal((await call(method, path)).status, 200, path)
  assert.deepEqual(received, ROUTES.map(() => ({ authorization: 'Bearer gateway-token', netid: 'student' })))
})

test('a refused token is reported as an outage, not as the student being signed out', async () => {
  for (status of [401, 503]) {
    for (const [method, path] of ROUTES) {
      const response = await call(method, path)
      assert.equal(response.status, 502, path)
      assert.deepEqual(await response.json(), { error: 'AI chat is unavailable right now' })
    }
  }
})

test('signed-out visitors never reach the gateway', async () => {
  received = []
  for (const [method, path] of ROUTES) assert.equal((await call(method, path, false)).status, 401, path)
  assert.deepEqual(received, [])
})
