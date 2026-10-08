import { act, Children, isValidElement, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

// Host tags are irrelevant to this hook-order test; keep component children without DOM/text nodes.
const Host = ({ children }: { children?: ReactNode }) => Children.toArray(children).filter(isValidElement);
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-runtime')>();
  return {
    ...runtime,
    jsx: (type: Parameters<typeof runtime.jsx>[0], props: Parameters<typeof runtime.jsx>[1], key?: string) =>
      runtime.jsx(typeof type === 'string' ? Host : type, props, key),
    jsxs: (type: Parameters<typeof runtime.jsxs>[0], props: Parameters<typeof runtime.jsxs>[1], key?: string) =>
      runtime.jsxs(typeof type === 'string' ? Host : type, props, key),
  };
});

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-dev-runtime')>();
  return {
    ...runtime,
    jsxDEV: (type: Parameters<typeof runtime.jsxDEV>[0], ...args: Tail<Parameters<typeof runtime.jsxDEV>>) =>
      runtime.jsxDEV(typeof type === 'string' ? Host : type, ...args),
  };
});

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;

const { detailList, loadedFacet, resolveFetch } = vi.hoisted(() => ({
  detailList: vi.fn(),
  loadedFacet: { id: '119', translations: [], code: 'colour', isPrivate: false },
  resolveFetch: { current: undefined as undefined | (() => void) },
}));

vi.mock('@deenruv/react-ui-devkit', () => {
  const Empty = () => null;
  return {
    useDetailView: () => {
      const [entity, setEntity] = useState<typeof loadedFacet | null>(null);
      const fetchEntity = () =>
        new Promise<typeof loadedFacet>((resolve) => {
          resolveFetch.current = () => {
            setEntity(loadedFacet);
            resolve(loadedFacet);
          };
        });
      return {
        id: '119',
        entity,
        form: { base: { watch: () => [], setField: vi.fn(), formState: { errors: {} } } },
        fetchEntity,
        additionalData: {},
        setAdditionalData: vi.fn(),
      };
    },
    useTranslation: () => ({ t: (key: string) => key }),
    useSettings: () => ({ translationsLanguage: 'en' }),
    EntityChannelManagementBulkAction: (tableId: string) => {
      // Preserve the real helper's hook-using contract instead of replacing it with a plain stub.
      const [action] = useState(() => ({ label: `channel action for ${tableId}` }));
      return [action];
    },
    DetailList: (props: { additionalBulkActions: Array<{ label: string }> }) => {
      detailList(props);
      return null;
    },
    ListLocations: { 'facet-values-list': { selector: {} } },
    CustomCard: ({ children }: { children: ReactNode }) => children,
    CardIcons: { basic: Empty, tag: Empty },
    Input: Empty,
    Label: Empty,
    Switch: Empty,
    DetailViewMarker: Empty,
    EntityCustomFields: Empty,
  };
});

vi.mock('./AddFacetValueDialog.js', () => ({ AddFacetValueDialog: () => null }));

import { FacetsDetailView } from './FacetDetailView.js';

describe('FacetsDetailView facet values', () => {
  it('keeps its hook order when an existing facet loads on the mounted editor', async () => {
    const HTMLElement = function HTMLElement() {};
    const HTMLIFrameElement = function HTMLIFrameElement() {};
    const document = { activeElement: null };
    const globalState = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
      window?: {
        event: undefined;
        HTMLElement: typeof HTMLElement;
        HTMLIFrameElement: typeof HTMLIFrameElement;
        document: typeof document;
        addEventListener: ReturnType<typeof vi.fn>;
        removeEventListener: ReturnType<typeof vi.fn>;
      };
    };
    globalState.IS_REACT_ACT_ENVIRONMENT = true;
    globalState.window = {
      event: undefined,
      HTMLElement,
      HTMLIFrameElement,
      document,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const ownerDocument = {
      nodeType: 9,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      activeElement: null,
      documentElement: { namespaceURI: 'http://www.w3.org/1999/xhtml' },
      defaultView: globalState.window,
    };
    const container = {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const root = createRoot(container as unknown as Parameters<typeof createRoot>[0]);

    try {
      await act(async () => root.render(<FacetsDetailView />));
      expect(detailList).not.toHaveBeenCalled();
      await act(async () => resolveFetch.current?.());
      expect(detailList).toHaveBeenCalled();
      expect(detailList.mock.lastCall?.[0].additionalBulkActions).toEqual([
        { label: 'channel action for facet-values-list' },
      ]);
    } finally {
      await act(async () => root.unmount());
      delete globalState.IS_REACT_ACT_ENVIRONMENT;
      delete globalState.window;
    }
  });
});
