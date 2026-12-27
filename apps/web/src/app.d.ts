declare global {
  namespace App {
    interface SessionUser {
      id: string;
      name: string;
      email: string;
      role: "developer" | "owner" | "manager" | "finance";
      siteId: string;
    }

    interface SessionSite {
      id: string;
      code: string;
      name: string;
      address: string;
      phone: string | null;
      email: string | null;
      website: string | null;
      description: string | null;
      timezone: string;
    }

    interface Locals {
      user: SessionUser | null;
      site: SessionSite | null;
    }
  }
}

export {};
