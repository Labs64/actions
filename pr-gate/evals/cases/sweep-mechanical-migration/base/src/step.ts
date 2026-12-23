export async function step(name: string): Promise<void> {
  performance.mark(name)
}
