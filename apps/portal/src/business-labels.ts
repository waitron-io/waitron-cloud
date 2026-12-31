export function businessLabels(names: string[]) {
 return names.map((name, i) => names.indexOf(name) === names.lastIndexOf(name)
  ? name : `${name} · ${names.slice(0, i + 1).filter(n => n === name).length}`);
}
