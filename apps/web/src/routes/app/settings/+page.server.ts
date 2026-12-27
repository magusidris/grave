import { asHttpError, serverApi } from "$lib/server/api";
import type { PageServerLoad } from "./$types";

interface AccountPayload {
  profile: {
    id: string;
    name: string;
    email: string;
    role: "developer" | "owner" | "manager" | "finance";
    siteId: string;
    lastLoginAt: string | null;
    createdAt: string;
  };
  twoFactor: {
    enabled: boolean;
    enabledAt: string | null;
    recoveryCodesRemaining: number;
  };
}

export const load: PageServerLoad = async (event) => {
  try {
    const account = await serverApi<AccountPayload>(event, "/auth/profile");
    return account;
  } catch (error) {
    asHttpError(error);
  }
};
