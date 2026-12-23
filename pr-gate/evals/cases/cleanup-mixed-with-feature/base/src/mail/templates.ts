export function render(t: string, d: any) {
  var r = t
  for (var k in d) {
    if (d.hasOwnProperty(k)) {
      var v = d[k]
      if (v == null) {
        v = ''
      }
      r = r.split('{{' + k + '}}').join(String(v))
    }
  }
  return r
}

export function subject(t: string, d: any) {
  var s = render(t, d)
  s = s.split('\n').join(' ')
  if (s.length > 78) {
    s = s.substring(0, 77) + '…'
  }
  return s
}
