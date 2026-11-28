import { XavierError } from "./types.js";

export interface WalletSession {
  address: `0x${string}`;
  email: string;
  signHash(hash: `0x${string}`): Promise<`0x${string}`>;
}

export async function connectWallet(clientId: string): Promise<WalletSession> {
  try {
    
    const { Web3Auth } = await import("@web3auth/modal");
    const { WEB3AUTH_NETWORK } = await import("@web3auth/base");

    const w3a = new Web3Auth({
      clientId,
      web3AuthNetwork: WEB3AUTH_NETWORK.SAPPHIRE_DEVNET,
    } as never);

    await w3a.init();
    const provider = (await w3a.connect()) as {
      request: (args: {
        method: string;
        params?: unknown[];
      }) => Promise<unknown>;
    } | null;
    if (!provider) throw new Error("no provider");
    const info = await w3a.getUserInfo();
    const accounts = (await provider.request({ method: "eth_accounts" })) as
      | string[]
      | undefined;
    if (!accounts?.[0] || !info.email)
      throw new Error("missing account or email");
    const address = accounts[0] as `0x${string}`;
    return {
      address,
      email: info.email,
      signHash: async (hash) =>
        (await provider.request({
          method: "personal_sign",
          params: [hash, address],
        })) as `0x${string}`,
    };
  } catch (e) {
    throw new XavierError(
      "WALLET_FAILED",
      e instanceof Error ? e.message : undefined,
    );
  }
}
