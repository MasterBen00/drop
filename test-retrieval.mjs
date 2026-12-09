import { createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = process.env.DROP_TEST_ORIGIN ?? 'http://127.0.0.1:5195'
const token = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest('hex')
const send = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

test('ciphertext is retrieved once and only the receipt credential can acknowledge it', async () => {
  const auth = token()
  const receipt = token()
  const response = await fetch(origin + '/api/secrets', {
    method: 'POST',
    headers: { 'x-drop-auth': hash(auth), 'x-drop-ack': hash(receipt) },
    body: randomBytes(40),
  })
  assert.equal(response.status, 201)
  const { id, manageToken } = await response.json()
  const url = origin + '/api/secrets/' + id
  const state = async () => (await fetch(url + '/status', { headers: { Authorization: 'Bearer ' + manageToken } })).json()
  assert.equal((await send(url + '/acknowledge', { token: receipt })).status, 404)
  assert.equal((await state()).state, 'pending')
  assert.equal((await send(url + '/open', { auth })).status, 200)
  const retrieved = await state()
  assert.equal(retrieved.state, 'retrieved')
  assert.ok(retrieved.retrievedAt)
  assert.equal(retrieved.acknowledgedAt, null)
  assert.equal((await send(url + '/open', { auth })).status, 410)
  assert.equal((await send(url + '/acknowledge', { token: manageToken })).status, 404)
  assert.equal((await send(url + '/acknowledge', { token: auth })).status, 404)
  assert.equal((await send(url + '/acknowledge', { token: receipt })).status, 200)
  const acknowledged = (await state()).acknowledgedAt
  assert.ok(acknowledged)
  assert.equal((await send(url + '/acknowledge', { token: receipt })).status, 200)
  assert.equal((await state()).acknowledgedAt, acknowledged)
});
