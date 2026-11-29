import { createFileRoute, Link } from "@tanstack/react-router";
import { InfoPage, InfoSection } from "@/components/nestly/InfoPage";
import { pageHead, SITE_NAME } from "@/lib/site";

export const Route = createFileRoute("/roommates")({
  head: () =>
    pageHead({
      title: "Find a roommate in Pune",
      description:
        "Match with flatmates by budget, area, move-in date and lifestyle. Chat privately once you both say yes, then search for a place together.",
      path: "/roommates",
    }),
  component: RoommatesLanding,
});

function RoommatesLanding() {
  return (
    <InfoPage
      eyebrow="Roommates"
      title="Find someone to share a place with"
      intro={
        <p>
          Tell us your budget, preferred areas, move-in date and how you like to live. We'll show
          you people whose plans line up, with a compatibility score and the reasons behind it.
        </p>
      }
    >
      <div className="not-prose mb-10 flex flex-wrap gap-3">
        <Link
          to="/dashboard/roommates"
          className="inline-flex h-11 items-center rounded-full bg-ink px-5 text-[14px] font-semibold text-background hover:brightness-110"
        >
          Sign in to start matching
        </Link>
        <Link
          to="/search"
          search={{ mode: "rent" }}
          className="inline-flex h-11 items-center rounded-full border border-ink/12 px-5 text-[14px] font-medium text-ink hover:bg-ink/[0.04]"
        >
          Browse homes
        </Link>
      </div>

      <InfoSection title="How it works">
        <ul>
          <li>Create a short profile: budget, areas, move-in date, work or college, and habits.</li>
          <li>
            Browse people sorted by compatibility. Budget and area overlap, move-in timing and
            lifestyle (smoking, food, sleep, cleanliness, guests, pets) all count.
          </li>
          <li>Like or pass. When you both like each other, a private chat opens.</li>
          <li>
            Once you've found your people, create a rent group to shortlist homes, vote and split
            the rent.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="Privacy and safety">
        <ul>
          <li>
            Profiles are only visible to signed-in {SITE_NAME} users, and you can pause yours any
            time.
          </li>
          <li>
            Phone numbers and emails are never shown on profiles. Share them in chat only when
            you're ready.
          </li>
          <li>
            Gender preferences are respected both ways: you'll only see people who'd also be open to
            you.
          </li>
          <li>Meet in a public place first, and never send money to someone you haven't met.</li>
        </ul>
      </InfoSection>
    </InfoPage>
  );
}
