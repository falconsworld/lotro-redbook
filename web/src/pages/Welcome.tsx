import { ArrowRight, Hash, ScrollText, Share2 } from 'lucide-react';
import { Card } from '../ui';
import type { Section } from '../App';

/** The front page: what the Red Book is, and a card for each section this user can open. */
export default function Welcome({ username, sections, go }: { username: string; sections: Section[]; go: (to: string) => void }) {
  return (
    <div className="anim-fade mx-auto max-w-4xl">
      <div className="flex items-center gap-4">
        <img src="/icon.svg" alt="" className="size-14" />
        <div>
          <p className="text-sm text-muted-foreground">Welcome, {username}</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">LOTRO Red Book</h1>
        </div>
      </div>

      <p className="mt-6 text-lg text-muted-foreground">
        One standardized, central home for Lord of the Rings Online data: read straight from the game, kept in one place,
        and shared with everyone who needs it.
      </p>

      <Card className="mt-8 border-gold/30 p-6">
        <h2 className="font-serif text-xl font-semibold">Why "Red Book"?</h2>
        <div className="mt-3 grid gap-3 text-sm leading-relaxed text-muted-foreground">
          <p>
            It's named after the <span className="text-foreground">Red Book of Westmarch</span>, the hobbits' record of
            everything. In Tolkien's story, Bilbo began it with his own adventure, <em>There and Back Again</em>. Frodo
            carried it on with the War of the Ring and gave it to Sam to finish. Sam's family kept it for generations at
            Westmarch, which gave the book its name. Tolkien presents <em>The Hobbit</em> and <em>The Lord of the Rings</em>{' '}
            as drawn from its pages.
          </p>
          <p>
            This Red Book does the same job for the game. Instead of facts scattered across spreadsheets, wikis and plugin
            files, everything is written down once, in one shape, in one place, and anyone you let in can read it.
          </p>
        </div>
      </Card>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {[
          { icon: Hash, title: 'Every record numbered', text: 'Each record gets its own RB number, never reused, so anything in the book can be pointed to exactly.' },
          { icon: ScrollText, title: 'Every change recorded', text: 'The Activity log keeps who changed what and when, and it can never be edited.' },
          { icon: Share2, title: 'Shared', text: 'Sign in from anywhere you host it, or export tables for LOTRO plugins to load.' },
        ].map(({ icon: Icon, title, text }) => (
          <Card key={title} className="p-5">
            <Icon className="size-5 text-gold" />
            <h3 className="mt-3 font-semibold">{title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{text}</p>
          </Card>
        ))}
      </div>

      {sections.length > 0 && (
        <>
          <h2 className="mt-10 font-serif text-xl font-semibold">Open the book</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {sections.map(({ to, label, icon: Icon, description }) => (
              <button key={to} onClick={() => go(to)}
                className="group cursor-pointer rounded-xl border bg-card p-5 text-left shadow-sm transition-colors hover:border-gold/60 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none">
                <div className="flex items-start justify-between">
                  <Icon className="size-5 text-gold" />
                  <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                </div>
                <h3 className="mt-3 font-semibold">{label}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{description}</p>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
