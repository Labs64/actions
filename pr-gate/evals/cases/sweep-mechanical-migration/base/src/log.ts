type Level = 'debug' | 'info' | 'warn' | 'error'

const write = (level: Level, message: string): void => console.log(JSON.stringify({ level, message }))

export const log = {
  /** @deprecated Use the method named after the level. */
  write,
  debug: (message: string) => write('debug', message),
  info: (message: string) => write('info', message),
  warn: (message: string) => write('warn', message),
  error: (message: string) => write('error', message),
}
