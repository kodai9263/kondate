import Link from "next/link";
import { formatTrialEnd } from "@/lib/billing/freeTrial";

export function FreeTrialNotice({ expiresAt, expired = false }: { expiresAt: string; expired?: boolean }) {
  return <aside className="my-4 rounded-lg border border-kondate-line bg-white p-4 text-sm leading-7">
    <p>{expired ? "無料体験が終了しました。保存したデータは残っています。" : `無料体験中：${formatTrialEnd(expiresAt)}まで（日本時間）`}</p>
    <p className="text-xs text-kondate-muted">無料体験中でも個人プラン（月300円・年3,000円）または家族プラン（月480円・年4,800円）に切り替えられます。購入を確定すると、その時点から料金が発生します。体験終了だけでは課金されません。</p>
    <Link href="/pricing" className="inline-flex min-h-11 items-center underline">継続利用のプランを見る</Link>
  </aside>;
}
