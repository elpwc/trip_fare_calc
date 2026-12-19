/**
 * 统一的成员/朋友类型定义
 * 包含所有可能的字段，根据上下文可选使用
 */
export type Member = {
	id: string;
	name: string;
	description: string;
	participationCount: number;
	isSelf?: boolean;
	trips?: { id: string; name: string; startDate?: string | null; createdAt: string }[];
};

/**
 * 朋友类型 - 包含完整信息，包括参加过的旅行
 */
export type Friend = Member & {
	trips: { id: string; name: string; startDate?: string | null; createdAt: string }[];
};

/**
 * 旅行成员类型 - 旅行中的参与者
 */
export type TripMember = Member & {
	isSelf: boolean;
};

/**
 * 账单中的欠款信息
 */
export type BillOwed = {
	id: string;
	friendId: string;
	shareAmount?: number;
	isCustomShare?: boolean;
};

export type TripCollaborator = {
	id: string;
	name: string;
	joinedAt: string;
};

export type TripShareHistoryUser = {
	id: string;
	name: string;
	isActive: boolean;
};

/**
 * 账单类型
 */
export type RecordedRate = {
	base: string;
	recordedAt: string;
	source: string;
	rates: Record<string, number>;
	dates: Record<string, string>;
};

export type Settlement = {
	id: string;
	billIds: string[];
	currency: string;
	payments: (FlowItem & { settledAt: string; actor: string })[];
	complete: boolean;
};

export type Bill = {
	recordedRate?: RecordedRate | null;
	version?: number;
	id: string;
	payerId: string;
	amount: number;
	currency?: string;
	owedFriends: BillOwed[];
	name: string;
	category: string;
	status: string;
	paymentMethod?: string;
	description?: string;
	latitude: number | null;
	longitude: number | null;
	createdAt: string;
	createdById?: string;
	createdByName?: string;
};

/**
 * 旅行类型
 */
export type Trip = {
	revision?: number;
	settlements?: Settlement[];
	id: string;
	name: string;
	description?: string;
	recordBillLocation?: boolean;
	createdAt: string;
	startDate?: string;
	members: TripMember[];
	bills: Bill[];
	isOwner?: boolean;
	ownerName?: string;
	ownerUserId?: string;
	isShared?: boolean;
	collaboratorCount?: number;
	collaborators?: TripCollaborator[];
	shareHistory?: TripShareHistoryUser[];
};

/**
 * 结算流水类型
 */
export type FlowItem = {
	id: string;
	fromId: string;
	toId: string;
	fromName: string;
	toName: string;
	amount: number;
	currency: string;
	originalTotals: { currency: string; amount: number }[];
	createdAt: string;
};
