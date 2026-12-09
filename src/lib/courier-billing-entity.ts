export function billingEntity(sender = '') {
  if (/\(ME\)|moganad/i.test(sender)) return 'Moganad Estate';
  if (/\(GE\)|gowri/i.test(sender)) return 'Gowri Estates';
  if (/msp coffee/i.test(sender)) return 'MSP Coffee';
  if (/stanmore/i.test(sender)) return 'Stanmore Estate';
  return 'Entity unconfirmed';
}
