import { parentPort, workerData } from 'node:worker_threads'
import { writeProfileStateBackup } from './profile-state-backup-job'
import { installWorkerSendLedger } from '../../../worker-threads/worker-send-ledger'
import { isPlainRecord } from '../../../../shared/validation/plain-record'

installWorkerSendLedger('orca-profile-state-backup')

if (!parentPort) {
  throw new Error('Profile state backup must run on a worker thread')
}
const port = parentPort
async function run(request: unknown) {
  if (isPlainRecord(request) && request.kind === 'verify-orcab-startup') {
    const { userDataPath, orcaHome, recoveryRoot, expectedBuildId } = request
    if (
      typeof userDataPath !== 'string' ||
      typeof orcaHome !== 'string' ||
      typeof recoveryRoot !== 'string' ||
      typeof expectedBuildId !== 'string'
    ) {
      throw new Error('Invalid startup verification request')
    }
    const { verifyStartupInWorker } =
      await import('../../../orcab-recovery/data/startup-disposition-worker.js')
    return verifyStartupInWorker({ userDataPath, orcaHome, recoveryRoot, expectedBuildId })
  }
  if (
    !isPlainRecord(request) ||
    typeof request.databasePath !== 'string' ||
    typeof request.profileId !== 'string' ||
    typeof request.targetPath !== 'string' ||
    (request.temporaryPath !== undefined && typeof request.temporaryPath !== 'string')
  ) {
    throw new Error('Invalid profile state backup request')
  }

  await writeProfileStateBackup({
    databasePath: request.databasePath,
    profileId: request.profileId,
    targetPath: request.targetPath,
    temporaryPath: request.temporaryPath
  })
  return { ok: true }
}

void run(workerData)
  .then(
    (result) => port.postMessage(result),
    (error: unknown) => port.postMessage({ ok: false, error: String(error) })
  )
  .finally(() => port.close())
