export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return list;
  }
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function dodgeOffset(index: number, from: number, over: number, height: number): number {
  if (index === from) return 0;
  if (from < over && index > from && index <= over) return -height;
  if (from > over && index < from && index >= over) return height;
  return 0;
}

export function indexFromDelta(from: number, dy: number, height: number, count: number): number {
  if (height <= 0) return from;
  const shifted = from + Math.round(dy / height);
  return Math.max(0, Math.min(count - 1, shifted));
}
