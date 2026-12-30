type ModifierKeys = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>

/** The browser gives these clicks a meaning of their own, such as opening a new tab. */
export function isModifiedClick(event: ModifierKeys): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}
