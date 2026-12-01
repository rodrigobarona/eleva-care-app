import { PlatformDisclaimer } from '@/components/shared/ui-utilities/PlatformDisclaimer';
import { Card, CardContent } from '@/components/ui/card';
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel';
import { db } from '@/drizzle/db';
import { getCachedUsersByIds } from '@/lib/cache/clerk-cache';
import { HOME_EXPERTS_CACHE_TAG } from '@/lib/constants/cache-tags';
import { CATEGORY_TRANSLATABLE_FIELDS, localizeContent } from '@/lib/i18n/content';
import { Link } from '@/lib/i18n/navigation';
import {
  CATEGORY_CONTENT_OPTIONS,
  contentLang,
  expertContentOptions,
} from '@/lib/i18n/public-content';
import { eq } from 'drizzle-orm';
import { getLocale, getTranslations } from 'next-intl/server';
import { unstable_cache } from 'next/cache';
import Image from 'next/image';

/**
 * Load the experts shown on the home page.
 *
 * Wrapped in `unstable_cache` so the home page can be statically rendered (ISR).
 * Without it, the Upstash Redis client's `no-store` fetches (via getCachedUsersByIds)
 * forced `/[locale]` (the home page) to be server-rendered on every request,
 * burning Fluid Active CPU on the most visited page.
 *
 * The cached rows are the same for every locale (they carry the stored
 * translations); ExpertsSection picks the visitor's language after reading them.
 */
const getHomeExperts = unstable_cache(
  async () => {
    // Optimize: Get only published profiles with necessary fields and limit to top experts
    const profiles = await db.query.ProfileTable.findMany({
      where: ({ published }) => eq(published, true),
      with: {
        primaryCategory: true,
      },
      orderBy: ({ order }) => order,
      limit: 12, // Limit to top 12 experts for better performance
    });

    if (profiles.length === 0) {
      return [];
    }

    // Get only the users that have profiles (batch request with caching)
    const users = await getCachedUsersByIds(profiles.map((profile) => profile.clerkUserId));

    // getCachedUsersByIds swallows Clerk errors and returns []. Throw instead so
    // neither unstable_cache nor the ISR page stores an empty carousel for an hour
    // (on revalidation Next keeps serving the previous page and retries).
    // A partial list is normal: a published profile can point at a deleted Clerk user.
    if (users.length === 0) {
      throw new Error(
        `Home experts: resolved 0/${profiles.length} Clerk users (Clerk error?); not caching`,
      );
    }

    return users
      .map((user) => {
        const profile = profiles.find((p) => p.clerkUserId === user.id);
        // No username, no profile page to link to.
        if (!profile || !user.username) return null;

        return {
          id: user.id,
          name: `${profile.firstName} ${profile.lastName}`,
          username: user.username,
          image: profile.profilePicture || user.imageUrl,
          headline: profile.headline || '',
          shortBio: profile.shortBio || '',
          contentLocale: profile.contentLocale,
          languages: profile.languages,
          translations: profile.translations,
          order: profile.order || 0,
          rating: '5.0',
          isTopExpert: profile.isTopExpert,
          isVerified: profile.isVerified,
          category: profile.primaryCategory
            ? {
                name: profile.primaryCategory.name,
                description: profile.primaryCategory.description,
                translations: profile.primaryCategory.translations,
              }
            : null,
        };
      })
      .filter((expert): expert is NonNullable<typeof expert> => expert !== null)
      .sort((a, b) => {
        // First sort by order (lower numbers come first)
        if (a.order !== b.order) {
          return a.order - b.order;
        }
        // If order is the same, sort by name as secondary criteria
        return a.name.localeCompare(b.name);
      });
  },
  // v2: rows carry translations and are localized after the cache.
  ['home-experts-v2'],
  { revalidate: 3600, tags: [HOME_EXPERTS_CACHE_TAG] },
);

type HomeExpert = Awaited<ReturnType<typeof getHomeExperts>>[number];

/** The profile fields an expert card shows. */
const CARD_FIELDS = ['headline', 'shortBio'] as const;

/** An expert card's text in the visitor's language, with `lang` where it differs. */
function localizeExpert(expert: HomeExpert, locale: string) {
  const options = expertContentOptions(expert);
  const profile = localizeContent(expert, CARD_FIELDS, locale, options);
  const category = expert.category
    ? localizeContent(
        expert.category,
        CATEGORY_TRANSLATABLE_FIELDS,
        locale,
        CATEGORY_CONTENT_OPTIONS,
      )
    : null;
  return {
    ...profile,
    category: category?.name || '',
    categoryLang: category
      ? contentLang(category.translations, 'name', locale, CATEGORY_CONTENT_OPTIONS)
      : undefined,
    shortBioLang: contentLang(expert.translations, 'shortBio', locale, options),
  };
}

const ExpertsSection = async () => {
  const [t, locale, homeExperts] = await Promise.all([
    getTranslations('experts'),
    getLocale(),
    getHomeExperts(),
  ]);
  const expertsWithPricing = homeExperts.map((expert) => localizeExpert(expert, locale));

  // Early return if no profiles
  if (expertsWithPricing.length === 0) {
    return null;
  }

  return (
    <section id="experts" className="w-full px-6 pb-24 pt-12 md:py-24 lg:px-8 lg:py-32">
      <div className="mx-auto max-w-2xl lg:max-w-7xl">
        <div className="mb-12">
          <h2 className="font-mono text-xs/5 font-normal uppercase tracking-widest text-eleva-neutral-900/70 data-[dark]:text-eleva-neutral-900/60">
            {t('title')}
          </h2>
          <h3 className="mt-2 text-pretty font-serif text-4xl font-light tracking-tighter text-eleva-primary data-[dark]:text-eleva-neutral-100 sm:text-6xl">
            {t('subtitle')}
          </h3>
        </div>
        <p className="mt-6 text-balance text-base font-light text-eleva-neutral-900 lg:text-xl">
          {t('description')}{' '}
          <PlatformDisclaimer>
            <button className="inline underline decoration-eleva-neutral-900/30 underline-offset-2 transition-colors hover:text-eleva-primary hover:decoration-eleva-primary">
              {t('disclaimerLink')}
            </button>
          </PlatformDisclaimer>
        </p>
        <Carousel
          className="-ml-2 mt-10"
          opts={{
            align: 'start',
            loop: false,
          }}
        >
          <CarouselContent className="-ml-6 pl-2 pt-1">
            {expertsWithPricing.map((expert) => (
              <CarouselItem
                key={expert.id}
                className="basis-[85%] pl-6 sm:basis-[45%] md:basis-1/2 lg:basis-[22%]"
              >
                <Link
                  href={{ pathname: '/[username]', params: { username: expert.username } }}
                  className="group overflow-visible"
                  prefetch={false}
                >
                  <Card className="overflow-visible border-none bg-transparent shadow-none">
                    {/* Image Container */}
                    <div className="relative aspect-[28/38] rounded-xl transition-all duration-300 ease-out hover:scale-[1.02] hover:shadow-xl">
                      <Image
                        src={expert.image}
                        alt={t('expertImageAlt', { name: expert.name })}
                        width={400}
                        height={520}
                        className="absolute inset-0 h-full w-full overflow-hidden rounded-xl object-cover"
                        loading="lazy"
                        quality={85}
                        sizes="(max-width: 767px) 85vw, (max-width: 1023px) 45vw, 22vw"
                        placeholder="blur"
                        blurDataURL="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAwIiBoZWlnaHQ9IjUyMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjUyMCIgZmlsbD0iI2YzZjRmNiIvPjwvc3ZnPg=="
                      />
                      {/* Top Expert Badge */}
                      {expert.isTopExpert && (
                        <div className="absolute bottom-4 left-4">
                          <span className="rounded-sm bg-white px-3 py-2 text-base font-medium text-eleva-neutral-900">
                            <span>{t('topExpertBadge')}</span>
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Content Container */}
                    <CardContent className="space-y-1 px-0 pt-4">
                      {/* Name and Rating */}
                      <div className="flex items-start justify-between">
                        <div className="flex w-full items-center justify-between">
                          <h3 className="flex items-center gap-1 text-lg font-semibold text-eleva-neutral-900">
                            {expert.name}
                            {expert.isVerified && (
                              <Image
                                src="/img/expert-verified-icon.svg"
                                alt={t('verifiedBadgeAlt')}
                                className="h-4 w-4"
                                aria-hidden="true"
                                width={16}
                                height={16}
                              />
                            )}
                          </h3>
                          <div className="ml-auto flex items-center gap-1">
                            <span className="text-xs text-amber-400" aria-hidden="true">
                              ★
                            </span>
                            <span className="text-xs font-light text-eleva-neutral-900">
                              {expert.rating}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Category */}
                      {expert.category && (
                        <div
                          className="flex items-center gap-2 pb-3 text-sm font-light text-eleva-neutral-900/80"
                          lang={expert.categoryLang}
                        >
                          {expert.category}
                        </div>
                      )}

                      {/* Short Bio */}
                      <p
                        className="text-balance text-base font-light text-eleva-neutral-900/80"
                        lang={expert.shortBioLang}
                      >
                        {expert.shortBio}
                      </p>
                    </CardContent>
                  </Card>
                </Link>
              </CarouselItem>
            ))}
          </CarouselContent>
          {expertsWithPricing.length > 4 && (
            <div className="absolute right-12 mt-8 hidden h-10 w-6 flex-row items-end justify-end lg:flex">
              <CarouselPrevious className="h-12 w-12" />
              <CarouselNext className="h-12 w-12" />
            </div>
          )}
        </Carousel>
      </div>
    </section>
  );
};

export default ExpertsSection;
