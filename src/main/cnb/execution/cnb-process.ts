import { runProcess } from '@orca/process-host'
import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import { launchProcessSpecOnWindowsWorker } from '../../git/command-runner/process-capture/process-spec-worker-launch'

export function runCnbProcess(spec: ProcessSpec): Promise<ProcessResult> {
  if (process.platform !== 'win32') {
    return runProcess(spec)
  }
  return runProcess({
    ...spec,
    // Starting the verified executable can block the Windows calling thread.
    launch: (processSpec, outputCapture) =>
      launchProcessSpecOnWindowsWorker(
        processSpec,
        undefined,
        spec.onChildTerminated ?? (() => {}),
        !spec.onChildTerminated,
        outputCapture
      )
  })
}
