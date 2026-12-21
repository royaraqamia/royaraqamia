import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  ApprovedNewsSource,
  NewsSourcesRepository,
} from '@/backend/repositories/news/news-sources-repository';
import type { NewsSource } from '@/shared/contracts/news';

type SourceRow = Pick<
  Database['public']['Tables']['news_sources']['Row'],
  'id' | 'name' | 'url' | 'tier'
>;

const SOURCE_COLUMNS = 'id, name, url, tier';

function mapSource(row: SourceRow): ApprovedNewsSource {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    tier: row.tier === 2 ? 2 : 1,
  };
}

function toNewsSource(source: ApprovedNewsSource): NewsSource {
  return {
    id: source.id,
    name: source.name,
    tier: source.tier,
  };
}

export function createNewsSourcesRepository(
  supabase: SupabaseClient<Database>
): NewsSourcesRepository {
  return {
    async listEnabled(): Promise<NewsSource[]> {
      const { data, error } = await supabase
        .from('news_sources')
        .select(SOURCE_COLUMNS)
        .eq('enabled', true)
        .order('name', { ascending: true });

      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => toNewsSource(mapSource(row)));
    },

    async findIdByUrl(url: string): Promise<string | null> {
      const { data, error } = await supabase
        .from('news_sources')
        .select('id')
        .eq('url', url)
        .maybeSingle();

      if (error) throw new Error(error.message);
      return data?.id ?? null;
    },

    async findById(id: string): Promise<NewsSource | null> {
      const { data, error } = await supabase
        .from('news_sources')
        .select(SOURCE_COLUMNS)
        .eq('id', id)
        .maybeSingle();

      if (error) throw new Error(error.message);
      return data ? toNewsSource(mapSource(data)) : null;
    },
  };
}
