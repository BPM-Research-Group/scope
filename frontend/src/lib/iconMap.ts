import type { ComponentType } from 'react';
import {
    Activity,
    ChartBar,
    ChartLine,
    ChartNetwork,
    Cpu,
    Database,
    File,
    FileCheck,
    FileJson,
    FileSpreadsheet,
    FileStack,
    FileText,
    Fingerprint,
    Grip,
    Layers,
    MonitorPlay,
    type LucideProps,
    Network,
    Pickaxe,
    Radar,
    ScanEye,
    ShieldCheck,
    TreePine,
    Trees,
    Ungroup,
    Waves,
    Waypoints,
    Workflow,
    Zap,
} from 'lucide-react';
import type { AssetType } from '~/types/files.types';

export const iconMap: Record<string, ComponentType<LucideProps>> = {
    database: Database,
    fileText: FileText,
    fingerprint: Fingerprint,
    workflow: Workflow,
    activity: Activity,
    fileSpreadsheet: FileSpreadsheet,
    fileJson: FileJson,
    treePine: TreePine,
    network: Network,
    grip: Grip,
    file: File,
    fileCheck: FileCheck,
    waves: Waves,
    pickaxe: Pickaxe,
    chartBar: ChartBar,
    fileStack: FileStack,
    layers: Layers,
    waypoints: Waypoints,
    chartNetwork: ChartNetwork,
    radar: Radar,
    ungroup: Ungroup,
    scanEye: ScanEye,
    shieldCheck: ShieldCheck,
    zap: Zap,
    cpu: Cpu,
    monitorPlay: MonitorPlay,
    chartLine: ChartLine,
    trees: Trees,
};

export const getIconComponent = (iconName: string): ComponentType<LucideProps> => {
    return iconMap[iconName] || FileText; // Default to FileText if icon not found
};

interface AssetTypeVisual {
    icon: ComponentType<LucideProps>;
    color: string;
    label: string;
}

export const ASSET_TYPE_VISUALS: Record<AssetType, AssetTypeVisual> = {
    ocelFile: {
        icon: Database,
        color: 'text-blue-500',
        label: 'OCEL',
    },
    ocptFile: {
        icon: FileText,
        color: 'text-green-500',
        label: 'OCPT',
    },
    ocpnFile: {
        icon: ChartNetwork,
        color: 'text-purple-500',
        label: 'OCPN',
    },
    ocptAsset: {
        icon: FileText,
        color: 'text-green-500',
        label: 'OCPT',
    },
    ocpnAsset: {
        icon: ChartNetwork,
        color: 'text-purple-500',
        label: 'OCPN',
    },
    ocelAsset: {
        icon: Database,
        color: 'text-blue-500',
        label: 'OCEL',
    },
    ocpfFile: {
        icon: Trees,
        color: 'text-yellow-500',
        label: 'OCPF',
    },
    ocpfAsset: {
        icon: Trees,
        color: 'text-yellow-500',
        label: 'OCPF',
    },
    ocelCollectionFile: {
        icon: FileStack,
        color: 'text-green-500',
        label: 'Case Collection',
    },
    identityOcptAsset: {
        icon: FileText,
        color: 'text-amber-500',
        label: 'Identity OCPT',
    },
    abstractionAsset: {
        icon: Layers,
        color: 'text-purple-500',
        label: 'Abstraction',
    },
    conformanceAsset: {
        icon: Radar,
        color: 'text-blue-500',
        label: 'Conformance',
    },
    flowAsset: {
        icon: Zap,
        color: 'text-yellow-500',
        label: 'Flow',
    },
};
