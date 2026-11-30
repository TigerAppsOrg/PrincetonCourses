const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createStudentAppClient } = require('../importers/studentAppClient')
const { distributionFromDetails, planBackfill } = require('../importers/backfillDistributions')

test('student-app details use OAuth and accept its object-shaped response', async () => {
  let tokens = 0
  const client = createStudentAppClient({ consumerKey: 'test', consumerSecret: 'test', fetchImpl: async (url, options) => {
    if (String(url).endsWith('/token')) {
      tokens++
      return Response.json({ access_token: 'test-token', expires_in: 3600 })
    }
    assert.equal(new URL(url).pathname, '/student-app/1.0.3/courses/details')
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    return Response.json({ course_details: { course_detail: { distribution_area_short: 'LA' } } })
  } })
  const details = await Promise.all([client.courseDetails(1274, '001'), client.courseDetails(1274, '002')])
  assert.deepEqual(details.map(distributionFromDetails), ['LA', 'LA'])
  assert.equal(tokens, 1)
})

test('an expired OAuth token is refreshed once on 401', async () => {
  let tokens = 0
  const client = createStudentAppClient({ consumerKey: 'test', consumerSecret: 'test', fetchImpl: async url => {
    if (String(url).endsWith('/token')) return Response.json({ access_token: 'token-' + ++tokens })
    if (tokens === 1) return new Response('', { status: 401 })
    return Response.json({ course_details: { course_detail: { distribution_area_short: 'HA or SA' } } })
  } })
  assert.equal(distributionFromDetails(await client.courseDetails(1274, '001')), 'HA OR SA')
  assert.equal(tokens, 2)
})

test('a no-distribution course is distinct from missing or invalid details', () => {
  assert.equal(distributionFromDetails({ distribution_area_short: null }), '')
  assert.throws(() => distributionFromDetails({}), /omit/)
  assert.throws(() => distributionFromDetails({ distribution_area_short: 'History' }), /Unrecognized/)
})

test('backfill fails before producing a write plan when any details lookup fails', async () => {
  const client = { courseDetails: async (_, id) => {
    if (id === 'bad') throw new Error('Temporary outage')
    return { distribution_area_short: 'LA' }
  } }
  await assert.rejects(planBackfill([{ _id: 1, courseID: 'ok' }, { _id: 2, courseID: 'bad' }], 1274, client), /Temporary outage/)
})
