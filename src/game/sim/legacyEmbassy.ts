/** Remove retired Embassy commands saved in action queues by older versions. */
export function dropRetiredEmbassyActions(...containers: unknown[]): void {
  for (const c of containers) {
    if (!c || typeof c !== 'object') continue;
    for (const value of Object.values(c as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      for (let i = value.length - 1; i >= 0; i--) {
        const item = value[i] as { action?: unknown; type?: unknown; command?: { action?: unknown } } | null;
        if (item && typeof item === 'object' && (item.action === 'embassy_aid' || item.type === 'embassy_aid' || (item.command && typeof item.command === 'object' && item.command.action === 'embassy_aid'))) value.splice(i, 1);
      }
    }
  }
}
