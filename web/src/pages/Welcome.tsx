import { BookOpen, Database, Users } from 'lucide-react';
import { Card } from '../ui';

export default function Welcome({ username }: { username: string }) {
  return (
    <div className="mx-auto max-w-3xl anim-fade">
      <div className="flex items-center gap-4">
        <img src="/icon.svg" alt="" className="size-14" />
        <div>
          <p className="text-sm text-muted-foreground">Welcome, {username}</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">LOTRO Red Book</h1>
        </div>
      </div>
      <p className="mt-6 text-muted-foreground">
        One standardized, central home for Lord of the Rings Online data. The book is empty for now: its first sections
        will appear here as they're added.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {[
          { icon: BookOpen, title: 'Standard', text: 'Every record follows the same shape, so data from any source lines up.' },
          { icon: Database, title: 'Central', text: 'One Postgres database instead of scattered spreadsheets and notes.' },
          { icon: Users, title: 'Shared', text: 'Sign in from anywhere you host it to read and add data.' },
        ].map(({ icon: Icon, title, text }) => (
          <Card key={title} className="p-5">
            <Icon className="size-5 text-gold" />
            <h2 className="mt-3 font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{text}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
