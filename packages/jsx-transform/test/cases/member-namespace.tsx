const Foo = {
  Bar: ({ children }: { children?: unknown }) => <em className="bar">{children as any}</em>,
  Deep: { Inner: () => <strong>deep</strong> },
};
const lower = { tag: (p: { x: string }) => <u>{p.x}</u> };

export default function App() {
  return (
    <div>
      <Foo.Bar>member</Foo.Bar>
      <Foo.Deep.Inner />
      <lower.tag x="lower member" />
      <svg>
        <svg:rect width="1" xlink:href="#a" />
      </svg>
      <this-is-custom some-attr="1" />
      <div aria-label="x" data-foo-bar="y" />
    </div>
  ); /*@M1*/
}
