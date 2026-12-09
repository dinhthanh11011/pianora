import { getTranslations, setRequestLocale } from "next-intl/server";
import { PracticeRoom } from "@/components/practice/PracticeRoom";

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ tab?: string }> };

export default async function PracticePage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { tab } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("practice");

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-8">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <PracticeRoom initialTab={tab} />
    </div>
  );
}
