import { createContext, useContext, type ReactNode } from "react";
import {
  useSessionCapabilities,
  type SessionCapabilities,
} from "@/hooks/use-session-capabilities";

type UserRoleContextType = SessionCapabilities;

const UserRoleContext = createContext<UserRoleContextType | null>(null);

export function UserRoleProvider({ children }: { children: ReactNode }) {
  const permissions = useSessionCapabilities();

  return (
    <UserRoleContext.Provider value={permissions}>
      {children}
    </UserRoleContext.Provider>
  );
}

export function useUserRole() {
  const context = useContext(UserRoleContext);
  if (!context) {
    throw new Error("useUserRole must be used within a UserRoleProvider");
  }
  return context;
}
