export function billingEntity(sender: string | null | undefined) {
  const name = sender?.trim() ?? '';
  if (/^ME$|\(\s*ME\s*\)|moganad/i.test(name)) return 'Moganad Estate';
  if (/^GE$|\(\s*GE\s*\)|gowri/i.test(name)) return 'Gowri Estates';
  if (/msp coffee/i.test(name)) return 'MSP Coffee';
  if (/stanmore/i.test(name)) return 'Stanmore Estate';
  return 'Entity unconfirmed';
}
