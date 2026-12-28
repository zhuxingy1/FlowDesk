import { execFile } from 'node:child_process'
import { cpus } from 'node:os'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface HardwareMetrics {
  cpu: {
    name: string
    usage: number | null
    temperature: number | null
    power: number | null
  }
  gpu: {
    name: string
    usage: number | null
    temperature: number | null
    power: number | null
  }
  updatedAt: number
}

interface CpuTimes {
  idle: number
  total: number
}

interface CpuSensors {
  temperature: number | null
  power: number | null
}

let previousCpuTimes = readCpuTimes()
let cpuSensorSupport: boolean | undefined
let cpuSensorSampleAt = 0
let cpuSensors: CpuSensors = { temperature: null, power: null }
let gpuInFlight: Promise<HardwareMetrics['gpu']> | null = null

function readCpuTimes(): CpuTimes {
  const samples = cpus()
  return samples.reduce<CpuTimes>((total, cpu) => ({
    idle: total.idle + cpu.times.idle,
    total: total.total + cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
  }), { idle: 0, total: 0 })
}

function readCpuUsage(): number | null {
  const current = readCpuTimes()
  const previous = previousCpuTimes
  previousCpuTimes = current
  const idleDelta = current.idle - previous.idle
  const totalDelta = current.total - previous.total
  if (totalDelta <= 0) return null
  return Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)))
}

function parseNumber(value: string | undefined): number | null {
  if (!value) return null
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : null
}

async function readGpu(): Promise<HardwareMetrics['gpu']> {
  const empty: HardwareMetrics['gpu'] = { name: 'GPU', usage: null, temperature: null, power: null }
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,temperature.gpu,power.draw', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 1800, encoding: 'utf8' }
    )
    const line = stdout.split(/\r?\n/).find((entry) => entry.trim())
    if (!line) return empty
    const parts = line.split(',').map((part) => part.trim())
    if (parts.length < 4) return empty
    return {
      name: parts.slice(0, -3).join(',') || 'GPU',
      usage: parseNumber(parts.at(-3)),
      temperature: parseNumber(parts.at(-2)),
      power: parseNumber(parts.at(-1))
    }
  } catch {
    return empty
  }
}

function getGpu(): Promise<HardwareMetrics['gpu']> {
  if (!gpuInFlight) {
    gpuInFlight = readGpu().finally(() => {
      gpuInFlight = null
    })
  }
  return gpuInFlight
}

async function readCpuSensors(): Promise<CpuSensors> {
  if (cpuSensorSupport === false) return cpuSensors
  if (cpuSensorSupport === true && Date.now() - cpuSensorSampleAt < 5000) return cpuSensors

  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$items = Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor | Where-Object { $_.Name -match 'CPU Package' -and ($_.Type -match 'Temperature|Power') } | Select-Object Name,Type,Value",
    'if ($items) { $items | ConvertTo-Json -Compress }'
  ].join('; ')

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 2500, encoding: 'utf8' }
    )
    cpuSensorSampleAt = Date.now()
    if (!stdout.trim()) {
      cpuSensorSupport = false
      return cpuSensors
    }
    cpuSensorSupport = true
    const entries = JSON.parse(stdout) as Array<{ Name?: string; Type?: string; Value?: number }> | { Name?: string; Type?: string; Value?: number }
    const sensors = Array.isArray(entries) ? entries : [entries]
    const next: CpuSensors = { temperature: null, power: null }
    for (const sensor of sensors) {
      const value = typeof sensor.Value === 'number' && Number.isFinite(sensor.Value) ? sensor.Value : null
      if (value === null) continue
      if (String(sensor.Type).includes('Temperature')) next.temperature = value
      if (String(sensor.Type).includes('Power')) next.power = value
    }
    cpuSensors = next
  } catch {
    cpuSensorSupport = false
  }
  return cpuSensors
}

export async function getHardwareMetrics(): Promise<HardwareMetrics> {
  const usage = readCpuUsage()
  const [gpu, sensors] = await Promise.all([getGpu(), readCpuSensors()])
  return {
    cpu: {
      name: cpus()[0]?.model.trim() || 'CPU',
      usage,
      ...sensors
    },
    gpu,
    updatedAt: Date.now()
  }
}
