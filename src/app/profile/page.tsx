import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const ru = locale !== "en";
  return {
    title: ru ? "Профиль" : "Profile",
    description: ru
      ? "Настройки профиля, безопасность и предпочтения прогулок."
      : "Profile settings, security and walk preferences.",
  };
}
import { Avatar } from "@/components/ui/Avatar";
import { ProfileSettings } from "@/components/features/profile/ProfileSettings";
import { SecuritySettings } from "@/components/features/profile/SecuritySettings";
import { PreferencesSettings } from "@/components/features/profile/PreferencesSettings";
import { auth } from "@/lib/auth/config";
import { redirect } from "next/navigation";


export default async function ProfilePage() {
  const locale = await getLocale();
  const t = await getTranslations("Profile");

  // Получаем сессию пользователя
  const session = await auth();

  // Если не авторизован - редирект на страницу входа
  if (!session?.user) {
    redirect("/signin");
  }

  // Провайдер прокидывается через JWT при входе (jwt callback в auth config)
  const provider = session.user.provider ?? "local";

  // Получаем настройки пользователя из базы данных
  const { getDb } = await import("@/lib/db/mongodb");
  const { ObjectId } = await import("mongodb");
  const db = await getDb();
  const usersCollection = db.collection("users");
  const dbUser = await usersCollection.findOne({ _id: new ObjectId(session.user.id) });

  const user = {
    name: session.user.name || "Пользователь",
    email: session.user.email || "",
    provider,
    locale: locale as "ru" | "en",
    avatarUrl: session.user.image || null,
    distanceUnit: (dbUser?.preferences?.distanceUnit as "km" | "mi") || "km",
    useCustomMapLocale: dbUser?.preferences?.useCustomMapLocale || false,
    mapLocale: (dbUser?.preferences?.mapLocale as "ru" | "en") || (locale as "ru" | "en"),
  };

  return (
      <div className="min-h-screen bg-atlas-paper py-12 px-4 sm:px-6">
        <div className="max-w-3xl mx-auto flex flex-col gap-8">

          {/* Заголовок страницы */}
          <div>
            <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">
              {t("title")}
            </h1>
            <p className="text-slate-500 mt-2 text-base">
              {t("subtitle")}
            </p>
          </div>

          {/* Блок с Аватаром */}
          <div className="flex flex-col sm:flex-row items-center gap-6 p-6 bg-[#fbf8ee] rounded-3xl border border-[#cbbd9f] shadow-card">
            <Avatar src={user.avatarUrl} alt={user.name} />
            <div className="text-center sm:text-left">
              <h2 className="text-2xl font-bold text-slate-900">{user.name}</h2>
              <p className="text-slate-500">{user.email}</p>
            </div>
          </div>

          {/* Секции настроек */}
          <div className="flex flex-col gap-6">
            <ProfileSettings
              initialName={user.name}
              initialEmail={user.email}
            />
            <SecuritySettings
              provider={user.provider}
            />
            <PreferencesSettings
              currentLocale={user.locale}
              distanceUnit={user.distanceUnit}
              useCustomMapLocale={user.useCustomMapLocale}
              mapLocale={user.mapLocale}
            />
          </div>

        </div>
      </div>
  );
}