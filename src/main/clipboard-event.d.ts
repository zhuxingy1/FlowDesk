declare module 'clipboard-event' {
  import { EventEmitter } from 'node:events'

  const listener: EventEmitter & {
    startListening(): void
    stopListening(): boolean
  }

  export default listener
}
