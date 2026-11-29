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
    const { Web3Auth, CONNECTOR_INITIAL_AUTHENTICATION_MODE } =
      await import("@web3auth/modal");
    const { EthereumPrivateKeyProvider } =
      await import("@web3auth/ethereum-provider");
    const { CHAIN_NAMESPACES, WEB3AUTH_NETWORK } =
      await import("@web3auth/base");

    const chainConfig = {
      chainNamespace: CHAIN_NAMESPACES.EIP155,
      chainId: "0x66eee", // Arbitrum Sepolia
      rpcTarget:
        "https://api.web3auth.io/infura-service/v1/0x66eee/BIaUahb9wX3hfc132LpaIXYFS3w2iqHU2NC7lSEm6fxjZQ1dbhg_h8gS0Hf0CKb7Hxl6NqSecCD307NoOf_Vtl4",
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
      multiInjectedProviderDiscovery: false,
      // v11: CONNECT_AND_SIGN waits for AUTHORIZED which may never fire under some chain configs.
      // CONNECT_ONLY settles on CONNECTED — same behaviour as v10.
      initialAuthenticationMode:
        CONNECTOR_INITIAL_AUTHENTICATION_MODE.CONNECT_ONLY,
    } as never);

    await w3a.init();

    // v11: connect() returns a CONNECTION object, not a provider.
    // The EVM provider lives on the "auth" connector.
    const connection = await w3a.connect();
    if (!connection) throw new Error("User cancelled or no provider returned");

    // Get the EVM provider from the auth connector (v11 pattern).
    const authConnector = (
      w3a as unknown as {
        getConnector(name: string): { provider: unknown } | null;
      }
    ).getConnector("auth");

    const provider = authConnector?.provider as
      | {
          request: (args: {
            method: string;
            params?: unknown[];
          }) => Promise<unknown>;
        }
      | null
      | undefined;

    type RpcProvider = {
      request: (args: {
        method: string;
        params?: unknown[];
      }) => Promise<unknown>;
    };

    function isRpcProvider(p: unknown): p is RpcProvider {
      return (
        typeof p === "object" &&
        p !== null &&
        typeof (p as { request?: unknown }).request === "function"
      );
    }

    const rpcProvider: RpcProvider = isRpcProvider(provider)
      ? provider
      : isRpcProvider(connection)
        ? connection
        : (() => {
            throw new Error("no provider");
          })();

    const info = await w3a.getUserInfo();
    const accounts = (await rpcProvider.request({ method: "eth_accounts" })) as
      | string[]
      | undefined;
    if (!accounts?.[0] || !info.email)
      throw new Error("missing account or email");

    const address = accounts[0] as `0x${string}`;
    return {
      address,
      email: info.email,
      signHash: async (hash) =>
        (await rpcProvider.request({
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
