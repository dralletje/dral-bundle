export default function App() {
  const name: string = "N";
  return (
    <div title="a &quot; b &amp; c" data-x='single "quoted"' data-ml="line1
      line2">
      Hello   {name}   world
      second line   with   spaces
      &nbsp;&amp;&lt;tag&gt;&copy;&#65;&#x42;&hearts;&unknown; &#xZZ;
      {"  literal  "}
      <span>   </span>
      <span>
      </span>
      <span> lead and trail </span>
      a{" "}b
      {name}{" "}{name}
      <pre>
        keep?   this
      </pre>
    </div>
  ); /*@M1*/
}
