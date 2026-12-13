import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];

export default function NoteMarkdown({ body }: { body: string }) {
  return <Markdown remarkPlugins={plugins} skipHtml
    components={{
      a: ({ children }) => <span className="p-note-md-link">{children}</span>,
      img: ({ alt }) => <span>{alt}</span>,
    }}>
    {body}
  </Markdown>;
}
