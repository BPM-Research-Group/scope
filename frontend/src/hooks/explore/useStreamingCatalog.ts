import { useQuery } from '@tanstack/react-query';
import { getStreamingCatalog } from '~/services/api';

/** The registered online algorithms and heuristics; fetched once per page load. */
export const useStreamingCatalog = () =>
    useQuery({ queryKey: ['streamingCatalog'], queryFn: getStreamingCatalog, staleTime: Infinity });
