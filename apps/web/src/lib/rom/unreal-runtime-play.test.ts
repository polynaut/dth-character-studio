import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Unreal's asset functions fail during Play, so the bridge must leave a job
// alone until it ends. The real `dth_runner.py` ticks against a fake `unreal`.

const BRIDGE = fileURLToPath(new URL('./unreal-runtime/dth_runner.py', import.meta.url))

const python =
  ['python3', 'python', 'py'].find((candidate) => {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    })
    return probe.status === 0 && probe.stdout.trim() === '3'
  }) ?? ''

const DRIVER = `import importlib.util, json, os, sys
from unittest.mock import MagicMock

saved = sys.argv[2]
unreal = MagicMock()
unreal.Paths.project_saved_dir.return_value = saved
editor = unreal.get_editor_subsystem.return_value
sys.modules["unreal"] = unreal
spec = importlib.util.spec_from_file_location("bridge", sys.argv[1])
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
ran = []
bridge._run = lambda job: ran.append(job) or {"state": "done"}
folder = os.path.join(saved, "DTHStudio")
os.makedirs(folder)
with open(os.path.join(folder, "job.json"), "w") as handle:
    json.dump({"version": bridge.JOB_VERSION}, handle)
steps = []
for playing in json.loads(sys.argv[3]):
    editor.is_in_play_in_editor.side_effect = RuntimeError("no") if playing is None else None
    editor.is_in_play_in_editor.return_value = playing
    bridge._tick(2.0)
    steps.append({"ran": len(ran), "files": sorted(os.listdir(folder))})
print(json.dumps({"steps": steps, "warnings": unreal.log_warning.call_count}))
`

function tick(playing: Array<boolean | null>) {
  const dir = mkdtempSync(join(tmpdir(), 'dth-unreal-play-'))
  const driver = join(dir, 'drive.py')
  writeFileSync(driver, DRIVER, 'utf8')
  return JSON.parse(
    execFileSync(python, [driver, BRIDGE, join(dir, 'Saved'), JSON.stringify(playing)], {
      encoding: 'utf8',
    }),
  ) as { steps: Array<{ ran: number; files: Array<string> }>; warnings: number }
}

describe.skipIf(!python)('the bridge and Play mode', () => {
  it('leaves the job unclaimed during play, says so once, and runs it afterwards', () => {
    expect(tick([true, true, false])).toEqual({
      steps: [
        { ran: 0, files: ['job.json'] },
        { ran: 0, files: ['job.json'] },
        { ran: 1, files: ['result.json'] },
      ],
      warnings: 1,
    })
  })

  it('runs the job when the editor cannot say whether it is playing', () => {
    expect(tick([null]).steps[0]?.ran).toBe(1)
  })
})
