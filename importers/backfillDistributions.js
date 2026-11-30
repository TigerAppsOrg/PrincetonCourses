// Repair only missing distribution fields. Dry-run unless --apply is supplied.
const fs = require('node:fs')
const { createStudentAppClient } = require('./studentAppClient')

function distributionFromDetails (details) {
  if (!Object.prototype.hasOwnProperty.call(details, 'distribution_area_short')) {
    throw new Error('Course details omit distribution_area_short; refusing to overwrite data')
  }
  if (details.distribution_area_short == null) return ''
  if (typeof details.distribution_area_short !== 'string') throw new Error('Invalid distribution value')
  const value = details.distribution_area_short.trim().toUpperCase()
  const valid = new Set(['CD', 'EC', 'EM', 'HA', 'LA', 'QCR', 'SA', 'SEL', 'SEN', 'QR', 'STL', 'STN'])
  if (value && !value.split(/\s+OR\s+/).every(code => valid.has(code))) throw new Error('Unrecognized distribution: ' + value)
  return value
}

async function planBackfill (courses, term, client) {
  const changes = []
  // Complete and validate every lookup before allowing any database writes.
  for (let i = 0; i < courses.length; i += 5) {
    const batch = await Promise.all(courses.slice(i, i + 5).map(async course => ({
      _id: course._id,
      previous: course.distribution,
      value: distributionFromDetails(await client.courseDetails(term, course.courseID))
    })))
    changes.push(...batch)
  }
  return changes
}

async function main () {
  require('dotenv').config()
  const mongoose = require('mongoose')
  const term = Number(process.argv[2])
  const apply = process.argv.includes('--apply')
  const backupIndex = process.argv.indexOf('--backup')
  const backup = backupIndex >= 0 ? process.argv[backupIndex + 1] : null
  if (!Number.isInteger(term) || term < 1000 || term > 9999 || (apply && !backup)) {
    throw new Error('Usage: node importers/backfillDistributions.js TERM [--apply --backup PATH]')
  }
  await mongoose.connect(process.env.MONGODB_URI)
  try {
    const collection = mongoose.connection.db.collection('courses')
    const courses = await collection.find({
      semester: term,
      $or: [{ distribution: { $exists: false } }, { distribution: null }, { distribution: '' }]
    }, { projection: { _id: 1, courseID: 1, distribution: 1 } }).toArray()
    const changes = await planBackfill(courses, term, createStudentAppClient())
    const withDistribution = changes.filter(change => change.value).length
    console.log(JSON.stringify({ term, examined: courses.length, withDistribution, withoutDistribution: changes.length - withDistribution, apply }))
    if (!apply || !changes.length) return
    fs.writeFileSync(backup, JSON.stringify({ term, createdAt: new Date().toISOString(), changes }, null, 2), { flag: 'wx', mode: 0o600 })
    const result = await collection.bulkWrite(changes.map(change => ({
      updateOne: {
        // Do not overwrite a course updated by another importer since the read.
        filter: { _id: change._id, semester: term, distribution: change.previous === undefined ? { $exists: false } : change.previous },
        update: { $set: { distribution: change.value } }
      }
    })))
    console.log(JSON.stringify({ matched: result.matchedCount, modified: result.modifiedCount, backup }))
    if (result.matchedCount !== changes.length) throw new Error('Some courses changed concurrently; inspect the backup and rerun')
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { distributionFromDetails, planBackfill }
