// Authenticated course details from OIT's supported student-app API.
// Share one OAuth token across concurrent requests; refresh after a 401.
function createStudentAppClient ({ consumerKey = process.env.CONSUMER_KEY, consumerSecret = process.env.CONSUMER_SECRET, fetchImpl = globalThis.fetch } = {}) {
  let tokenPromise
  let tokenExpiresAt = 0

  async function token () {
    if (!consumerKey || !consumerSecret) throw new Error('CONSUMER_KEY and CONSUMER_SECRET are required')
    if (!tokenPromise || Date.now() >= tokenExpiresAt) {
      tokenExpiresAt = Infinity
      tokenPromise = (async () => {
        const response = await fetchImpl('https://api.princeton.edu/token', {
          method: 'POST',
          headers: {
            Authorization: 'Basic ' + Buffer.from(consumerKey + ':' + consumerSecret).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: 'grant_type=client_credentials',
          signal: AbortSignal.timeout(20000)
        })
        if (!response.ok) throw new Error('OIT token request failed: HTTP ' + response.status)
        const data = await response.json()
        if (!data.access_token) throw new Error('OIT token response is missing access_token')
        tokenExpiresAt = Date.now() + Math.max(1, (Number(data.expires_in) || 3600) - 60) * 1000
        return data.access_token
      })().catch(error => { tokenPromise = undefined; throw error })
    }
    return tokenPromise
  }

  async function courseDetails (term, courseId) {
    const url = new URL('https://api.princeton.edu/student-app/1.0.3/courses/details')
    url.search = new URLSearchParams({ term, course_id: courseId, fmt: 'json' }).toString()
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const accessToken = await token()
        const response = await fetchImpl(url, {
          headers: { Authorization: 'Bearer ' + accessToken },
          signal: AbortSignal.timeout(20000)
        })
        if (response.status === 401) tokenExpiresAt = 0
        if (!response.ok) throw new Error('OIT course details failed: HTTP ' + response.status)
        const data = await response.json()
        const raw = data?.course_details?.course_detail
        const details = Array.isArray(raw) ? raw[0] : raw
        if (!details || typeof details !== 'object') throw new Error('Invalid OIT course details response')
        return details
      } catch (error) {
        if (attempt === 2) throw error
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
      }
    }
  }

  return { courseDetails }
}

module.exports = { createStudentAppClient }
