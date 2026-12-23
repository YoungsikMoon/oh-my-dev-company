import {
  BookOpen,
  Box,
  Bug,
  Code2,
  Folder,
  Lightbulb,
  List,
  Palette,
  Search,
  Star,
} from 'lucide-react';
const glyphs = new Map(
  Object.entries({
    folder: Folder,
    list: List,
    code: Code2,
    bug: Bug,
    search: Search,
    palette: Palette,
    light: Lightbulb,
    star: Star,
    box: Box,
    book: BookOpen,
  }),
);
export function OfficeIcon({ icon, size = 16 }: { icon: string; size?: number }) {
  const Icon = glyphs.get(icon) ?? Folder;
  return <Icon size={size} aria-hidden="true" />;
}
