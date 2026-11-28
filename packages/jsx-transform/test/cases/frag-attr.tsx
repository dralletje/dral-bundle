const Slot = (p: { icon?: unknown; label?: string }) => <div>{p.icon as any}{p.label}</div>;
export default function App() {
  return <Slot icon=<>frag-attr</> label="" />;
}
