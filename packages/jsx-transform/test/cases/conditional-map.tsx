type Item = { id: number; label: string };
const items: Item[] = [{ id: 1, label: "x" }, { id: 2, label: "y" }, { id: 3, label: "z" }];

export default function App() {
  const show = items.length > 2 as boolean; /*@M1*/
  const empty: Item[] = [];
  return (
    <ul>
      {show && <li className="flag">shown</li>}
      {!show ? <li>no</li> : null}
      {items.map((item: Item) => <li key={item.id} title={item.label}>{item.label}!</li>)}
      {empty.map((e) => <li key={e.id} />)}
      {items.length === 0 ? <li>none</li> : <li>{items.length} items</li>}
      {/* a comment child */}
      {}
      {false}{null}{undefined}{0}
    </ul>
  ); /*@M2*/
}
