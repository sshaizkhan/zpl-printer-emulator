/** Text with `code` in it. */
export default function RichText({ children }) {
  return children.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}
