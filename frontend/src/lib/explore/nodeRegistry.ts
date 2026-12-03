import type {
    ExploreFileNodeType,
    ExploreMinerNodeType,
    ExploreNodeCategory,
} from '~/types/explore/nodeTypesCategories';
import type { AssetType } from '~/types/files.types';

export type SidebarGroup = 'files' | 'miners' | 'streaming';

export interface SidebarGroupMeta {
    label: string;
    icon: string;
    menuClassName: string;
}

export interface NodeInputGroup {
    label: string;
    types: readonly AssetType[];
}

export interface NodeRegistryEntry {
    category: ExploreNodeCategory;
    allowedAssetTypes: readonly AssetType[];
    /** Describes named input groups for display in the node body hint. If omitted, falls back to allowedAssetTypes. */
    inputs?: readonly NodeInputGroup[];
    /** null = not user-placeable (spawned programmatically only) */
    sidebar: { label: string; icon: string; group: SidebarGroup } | null;
}

export const sidebarGroups: Record<SidebarGroup, SidebarGroupMeta> = {
    files: { label: 'File Input', icon: 'file', menuClassName: 'flex flex-row flex-wrap gap-1' },
    miners: { label: 'Miner', icon: 'pickaxe', menuClassName: 'flex flex-row flex-wrap gap-1' },
    streaming: { label: 'Streaming', icon: 'activity', menuClassName: 'flex flex-row flex-wrap gap-1' },
};

// satisfies ensures every file/miner node type has a registry entry.
// Visualization nodes are excluded — no component implementations yet.
type RegistrableNodeType = ExploreFileNodeType | ExploreMinerNodeType;

export const nodeRegistry = {
    // ── File nodes ─────────────────────────────────────────────────────────────
    ocptFileNode: {
        category: 'file',
        allowedAssetTypes: ['ocptFile'],
        sidebar: { label: 'OCPT File', icon: 'fileJson', group: 'files' },
    },
    ocelFileNode: {
        category: 'file',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'OCEL File', icon: 'fileSpreadsheet', group: 'files' },
    },
    ocpnFileNode: {
        category: 'file',
        allowedAssetTypes: ['ocpnFile'],
        sidebar: { label: 'OCPN File', icon: 'fileTree', group: 'files' },
    },
    ocpfFileNode: {
        category: 'file',
        allowedAssetTypes: ['ocpfFile'],
        sidebar: { label: 'OCPF File', icon: 'trees', group: 'files' },
    },
    ocelCollectionNode: {
        category: 'file',
        allowedAssetTypes: ['ocelCollectionFile'],
        sidebar: null,
    },
    abstractionFileNode: {
        category: 'file',
        allowedAssetTypes: ['abstractionAsset'],
        sidebar: null,
    },
    conformanceFileNode: {
        category: 'file',
        allowedAssetTypes: ['conformanceAsset'],
        sidebar: null,
    },
    eventStreamNode: {
        category: 'file',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'Event Stream', icon: 'activity', group: 'streaming' },
    },
    flowFileNode: {
        category: 'file',
        allowedAssetTypes: ['flowAsset'],
        sidebar: null,
    },

    // ── Miner nodes ────────────────────────────────────────────────────────────
    ocptMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile', 'ocelCollectionFile'],
        sidebar: { label: 'OCPT Miner', icon: 'treePine', group: 'miners' },
    },
    histogramMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'Histogram Filter', icon: 'chartBar', group: 'miners' },
    },
    caseNotionMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'Case Notions', icon: 'waves', group: 'miners' },
    },
    identityExtendMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocptAsset', 'ocptFile', 'identityOcptAsset', 'ocelCollectionFile'],
        inputs: [
            { label: 'Primary', types: ['ocptAsset', 'ocptFile'] },
            { label: 'Secondary', types: ['ocelAsset', 'ocelFile', 'ocelCollectionFile'] },
        ],
        sidebar: { label: 'Extend Identity', icon: 'scanEye', group: 'miners' },
    },
    flowMinerNode: {
        category: 'miner',
        allowedAssetTypes: [
            'ocptAsset',
            'ocptFile',
            'identityOcptAsset',
            'ocelAsset',
            'ocelFile',
            'ocelCollectionFile',
        ],
        inputs: [
            { label: 'Model', types: ['ocptAsset', 'ocptFile', 'identityOcptAsset'] },
            { label: 'Log', types: ['ocelAsset', 'ocelFile', 'ocelCollectionFile'] },
        ],
        sidebar: { label: 'Flow Visualization', icon: 'zap', group: 'miners' },
    },
    abstractionMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile', 'ocelAsset', 'ocptFile', 'ocptAsset', 'identityOcptAsset', 'ocelCollectionFile'],
        sidebar: { label: 'Abstraction', icon: 'layers', group: 'miners' },
    },
    ocpnMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocptFile', 'ocptAsset', 'ocpfFile', 'ocpfAsset'],
        sidebar: { label: 'OCPN Miner', icon: 'waypoints', group: 'miners' },
    },
    ocpfMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile', 'ocelAsset'],
        sidebar: { label: 'OCPF Miner', icon: 'trees', group: 'miners' },
    },
    resourceMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile', 'ocelCollectionFile'],
        sidebar: { label: 'Resource Miner', icon: 'waves', group: 'miners' },
    },
    kpiBuilderNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile', 'ocelAsset', 'ocelCollectionFile'],
        sidebar: { label: 'KPI Builder', icon: 'network', group: 'miners' },
    },
    conformanceMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocptAsset', 'ocptFile', 'identityOcptAsset', 'ocelFile', 'ocelAsset', 'abstractionAsset'],
        inputs: [
            {
                label: 'Input A',
                types: ['ocptAsset', 'ocptFile', 'identityOcptAsset', 'abstractionAsset'],
            },
            {
                label: 'Input B',
                types: ['ocptAsset', 'ocptFile', 'identityOcptAsset', 'ocelFile', 'ocelAsset', 'abstractionAsset', 'ocelCollectionFile'],
            },
        ],
        sidebar: { label: 'Conformance', icon: 'radar', group: 'miners' },
    },
    df2StreamMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'DF2 Stream Miner', icon: 'network', group: 'miners' },
    },
    ocptStreamMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        sidebar: { label: 'OCPT Stream Miner', icon: 'treePine', group: 'miners' },
    },
    onlineMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        inputs: [{ label: 'Event Stream', types: ['ocelFile'] }],
        sidebar: { label: 'Online Miner', icon: 'cpu', group: 'streaming' },
    },
    liveModelNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        inputs: [{ label: 'Online Miner', types: ['ocelFile'] }],
        sidebar: { label: 'Live Model', icon: 'monitorPlay', group: 'streaming' },
    },
    streamEvalNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelFile'],
        inputs: [{ label: 'Online Miner', types: ['ocelFile'] }],
        sidebar: { label: 'Stream Evaluation', icon: 'chartLine', group: 'streaming' },
    },
    caseClusteringMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelCollectionFile'],
        sidebar: { label: 'Clustering', icon: 'ungroup', group: 'miners' },
    },
    sanityCheckMinerNode: {
        category: 'miner',
        allowedAssetTypes: ['ocelCollectionFile'],
        sidebar: { label: 'Sanity Check', icon: 'fileCheck', group: 'miners' },
    },
} satisfies Record<RegistrableNodeType, NodeRegistryEntry>;
