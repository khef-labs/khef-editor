'use strict'

const { ipcMain } = require('electron')
const { compileTypst } = require('./typst.cjs')
const { resolveTypstSource } = require('./fs-ipc.cjs')
const jobs = new Map()

function cancelTypstPreviews(wcId) {
  for (const [key, job] of jobs) {
    if (wcId === undefined || job.wcId === wcId) {
      job.controller.abort()
      jobs.delete(key)
    }
  }
}

function registerTypstIpc() {
  ipcMain.handle('typst:preview', async (event, request) => {
    const wcId = event.sender.id
    if (!request || typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/.test(request.id)) throw new Error('Invalid preview request')
    const key = `${wcId}:${request.id}`
    if (jobs.has(key)) throw new Error('Duplicate preview request')
    if ([...jobs.values()].filter(j => j.wcId === wcId).length >= 4) throw new Error('Too many Typst previews. Try again shortly.')
    const job = { wcId, controller: new AbortController() }
    jobs.set(key, job)
    try {
      const context = await resolveTypstSource(wcId, request.sourcePath)
      if (job.controller.signal.aborted || event.sender.isDestroyed()) throw new Error('Preview cancelled')
      return await compileTypst({ ...context, content: request.content, signal: job.controller.signal })
    } finally {
      if (jobs.get(key) === job) jobs.delete(key)
    }
  })
  ipcMain.handle('typst:cancel', (event, id) => {
    if (typeof id !== 'string') return
    jobs.get(`${event.sender.id}:${id}`)?.controller.abort()
  })
}

module.exports = { registerTypstIpc, cancelTypstPreviews }
