function Thing({ a, children }) {
  return <div className={a}>{children}</div>;
}
export default function App() {
  const list = ["p", "q"];
  return (
    <Thing a="jsx-file">
      {list.map((x, i) => <span key={i}>{x}</span>)}
      <>  text &amp; more  </>
    </Thing>
  ); /*@M1*/
}
