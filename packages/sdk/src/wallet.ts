import { XavierError } from "./types.js";

export interface WalletSession {
  /** Web3Auth owner EOA. The on-chain payer is the smart account derived from it (returned by the API). */
  address: `0x${string}`;
  email: string;
  /** Sign a 32-byte hash (EIP-191 personal_sign over the raw bytes) with the owner key. */
  signHash(hash: `0x${string}`): Promise<`0x${string}`>;
}

/** Web3Auth social login → embedded wallet. Loaded lazily so the bundle cost is paid only at checkout. */
export async function connectWallet(clientId: string): Promise<WalletSession> {
  try {
    const { Web3Auth } = await import("@web3auth/modal");
    const { EthereumPrivateKeyProvider } =
      await import("@web3auth/ethereum-provider");
    const { CHAIN_NAMESPACES, WEB3AUTH_NETWORK } =
      await import("@web3auth/base");

    const chainConfig = {
      chainNamespace: CHAIN_NAMESPACES.EIP155,
      chainId: "0x66eee", // Arbitrum Sepolia
      rpcTarget: "https://sepolia-rollup.arbitrum.io/rpc",
      displayName: "Arbitrum Sepolia",
      blockExplorerUrl: "https://sepolia.arbiscan.io",
      ticker: "ETH",
      tickerName: "Ethereum",
      logo: "https://cryptologos.cc/logos/arbitrum-arb-logo.png",
    };

    const privateKeyProvider = new EthereumPrivateKeyProvider({
      config: { chainConfig },
    });

    const w3a = new Web3Auth({
      clientId,
      web3AuthNetwork: WEB3AUTH_NETWORK.SAPPHIRE_DEVNET,
      privateKeyProvider,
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
