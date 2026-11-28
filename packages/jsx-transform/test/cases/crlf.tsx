export default function App() {
  const t: string = "crlf";
  return (
    <div>
      line one
      line two {t}
    </div>
  ); /*@M1*/
}
