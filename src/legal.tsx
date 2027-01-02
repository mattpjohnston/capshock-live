import type { Child } from "hono/jsx";
import { home, privacy, terms } from "./discovery.ts";
import { documentHtml } from "./site.tsx";

const updated = "2027-01-02";
const updatedLabel = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(
  Date.parse(updated),
);

// Draft markers stay visible on the page until the operator supplies each detail.
function Placeholder({ name }: { name: string }) {
  return <mark>{"[PLACEHOLDER: " + name + "]"}</mark>;
}

function Section({ title, children }: { title: string; children: Child }) {
  return (
    <section>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

function legalHtml(page: typeof privacy | typeof terms, description: string, intro: string, sections: Child) {
  return documentHtml(
    { title: page.name + ", CapShock Live", description, modified: updated, trail: [home, page] },
    <main class="legal">
      <section>
        <h1>{page.name}</h1>
        <div>
          <p>{intro}</p>
          <p class="source">
            Last updated <time datetime={updated}>{updatedLabel}</time>
          </p>
        </div>
      </section>
      {sections}
    </main>,
  );
}

function privacyHtml() {
  return legalHtml(
    privacy,
    "What personal data CapShock Live collects, why we use it, who processes it, how long we keep it and your UK GDPR rights.",
    "This notice explains what personal data CapShock Live collects, why we use it and how long we keep it. You can use the free dashboard without an account.",
    <>
      <Section title="Who we are">
        <p>
          <Placeholder name="Legal Name" /> runs CapShock Live and is the data controller. That means we decide how and
          why your personal data is used.
        </p>
        <p>
          Address: <Placeholder name="Registered/Business Address" />
        </p>
        <p>
          Email: <Placeholder name="Contact Email" />
        </p>
      </Section>
      <Section title="What we collect">
        <h3>Free alert waitlist</h3>
        <p>
          We store your email address and the date you joined. Free negative price alerts have not launched yet. Joining
          the waitlist lets us email you when they do.
        </p>
        <h3>CapShock Pro</h3>
        <p>
          We store your email address, your plan, its status, the alert threshold you set, and the Stripe IDs for your
          checkout, customer record and subscription. We also store a random access code that matches the cookie in your
          browser. Pro price alerts appear on the dashboard while it is open. We do not send them by email.
        </p>
        <h3>Payments</h3>
        <p>
          Stripe collects your card and billing details on its own checkout page. We can see your name, billing details
          and payment history in our Stripe account. We never receive your full card number.
        </p>
        <h3>Postcode lookup</h3>
        <p>
          Your browser sends us only the first part of your postcode, such as SW1A, and adds it to the page address. We
          pass that part to the National Energy System Operator (NESO) to get your regional forecast. We do not send
          NESO your IP address, and we do not save your postcode in our database.
        </p>
        <h3>Server logs</h3>
        <p>
          Cloudflare processes your IP address, browser type, the page address and the time of each request so it can
          deliver and protect the site.
        </p>
        <h3>Messages</h3>
        <p>If you email us, we receive your email address and whatever you tell us.</p>
      </Section>
      <Section title="Our cookie">
        <p>
          We set one cookie, <strong>capshock_pro</strong>, after you buy Pro. It keeps Pro unlocked in that browser for
          30 days. It is essential to the service you bought, so the law does not require us to ask for consent. We do
          not use advertising or analytics cookies.
        </p>
      </Section>
      <Section title="Why we use your data">
        <p>UK GDPR requires a lawful basis for each use.</p>
        <h3>Consent</h3>
        <p>
          We use your waitlist email address to tell you when free alerts launch. You can withdraw consent at any time
          by emailing <Placeholder name="Contact Email" />.
        </p>
        <h3>Contract</h3>
        <p>
          We use your Pro and payment data to take payment, unlock Pro, save your alert threshold, send messages about
          your subscription, and handle cancellations and refunds.
        </p>
        <h3>Legal obligation</h3>
        <p>We keep payment records for tax, and use your contact details to answer requests about your data rights.</p>
        <h3>Legitimate interests</h3>
        <p>
          We use server logs and access records to keep the site secure, prevent abuse and fix faults. We use your
          messages to reply to you. Our interest is in running a safe and reliable site.
        </p>
        <p>
          You do not have to give us your data. Without an email address we cannot add you to the waitlist, and without
          payment details Stripe cannot start a Pro subscription. We do not sell your data or make automated decisions
          that have a legal or similarly significant effect on you.
        </p>
      </Section>
      <Section title="Who processes your data">
        <h3>Stripe</h3>
        <p>
          Stripe takes payments and manages subscriptions for us. It also acts as a separate controller for some
          purposes, such as preventing fraud. Read <a href="https://stripe.com/gb/privacy">Stripe's privacy policy</a>.
        </p>
        <h3>Cloudflare</h3>
        <p>
          Cloudflare hosts the site, runs the network that delivers it and stores our database in its D1 service. Read{" "}
          <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>.
        </p>
        <h3>Transfers outside the UK</h3>
        <p>
          Stripe and Cloudflare may process data outside the UK, including in the United States. Their contracts protect
          these transfers through the UK Extension to the EU-US Data Privacy Framework or the UK International Data
          Transfer Addendum. Email us if you want a copy of these terms.
        </p>
        <p>We may also share data when the law requires it.</p>
      </Section>
      <Section title="How long we keep it">
        <h3>Waitlist email address</h3>
        <p>
          Until we send the launch email, you withdraw consent, or 12 months pass from the date you joined, whichever
          comes first.
        </p>
        <h3>Pro access record, alert threshold and Stripe IDs</h3>
        <p>While your subscription is active and for 12 months after it ends.</p>
        <h3>Payment records in our Stripe account</h3>
        <p>Six years after the end of the financial year in which you paid, for tax and legal claims.</p>
        <h3>Pro cookie</h3>
        <p>30 days in your browser, or until you delete it.</p>
        <h3>Server logs</h3>
        <p>Up to 7 days in our Cloudflare account.</p>
        <h3>Messages</h3>
        <p>12 months after we deal with your message.</p>
        <p>Deleted database records can stay in Cloudflare's recovery copies for up to 30 more days.</p>
      </Section>
      <Section title="Your rights">
        <p>Under UK GDPR you can ask us to:</p>
        <ul>
          <li>give you a copy of your data (access)</li>
          <li>correct data that is wrong or incomplete (rectification)</li>
          <li>delete your data (erasure)</li>
          <li>limit how we use your data (restriction)</li>
          <li>move data you gave us to you or another service (portability)</li>
          <li>stop using data we hold under legitimate interests (the right to object)</li>
        </ul>
        <p>
          You can also withdraw consent at any time. That does not affect anything we did before you withdrew it. Some
          rights depend on our reason for using the data.
        </p>
        <p>
          Email <Placeholder name="Contact Email" /> to use any of these rights. It is free, and we will reply within
          one month.
        </p>
      </Section>
      <Section title="Complaints">
        <p>
          Email <Placeholder name="Contact Email" /> if you are unhappy with how we use your data. We will acknowledge
          your complaint within 30 days, look into it and tell you the outcome.
        </p>
        <p>
          You can also complain to the UK data protection regulator, the Information Commission (ICO), formerly the
          Information Commissioner's Office. Use the{" "}
          <a href="https://ico.org.uk/make-a-complaint/">ICO complaint service</a> or call 0303&nbsp;123&nbsp;1113.
        </p>
      </Section>
      <Section title="Changes to this notice">
        <p>
          We will post changes here and update the date at the top. We will email you before we use data you have
          already given us for a new purpose.
        </p>
      </Section>
    </>,
  );
}

function termsHtml() {
  return legalHtml(
    terms,
    "Terms for CapShock Live and CapShock Pro, including prices, renewal, cancellation, refunds and your 14-day right to cancel.",
    "These terms apply when you use CapShock Live or subscribe to CapShock Pro.",
    <>
      <Section title="Who we are">
        <p>
          <Placeholder name="Legal Name" /> runs CapShock Live.
        </p>
        <p>
          Address: <Placeholder name="Registered/Business Address" />
        </p>
        <p>
          Email: <Placeholder name="Contact Email" />
        </p>
        <p>
          Our <a href={privacy.path}>privacy notice</a> explains how we use your personal data.
        </p>
      </Section>
      <Section title="What CapShock Live provides">
        <p>
          CapShock Live shows GB wholesale electricity prices, the fuel mix, grid constraints, carbon intensity and the
          Ofgem energy price cap. The data comes from Elexon BMRS, NESO and Ofgem. The dashboard, share card, 24-hour
          exports and embed are free.
        </p>
        <p>
          The site is for information only. It is not financial advice or energy tariff advice. Wholesale prices are not
          the price you pay at home, so check rates with your supplier before you choose a tariff.
        </p>
        <p>
          Source data can be late, incomplete or corrected after we show it. We show the time of each reading so you can
          judge how current it is.
        </p>
        <p>
          You can reuse the data under the licences set by Elexon, NESO and Ofgem. Keep the credits shown at the foot of
          each page.
        </p>
      </Section>
      <Section title="Paid plans">
        <h3>CapShock Pro, £7/month</h3>
        <p>Renews every month.</p>
        <h3>CapShock Pro Early Pass, £19/year</h3>
        <p>Renews every year.</p>
        <h3>What you get</h3>
        <p>
          Both plans let you set a price alert on the dashboard and download the full settlement archive as CSV or JSON.
          Alerts appear only while the dashboard is open.
        </p>
        <h3>Payment and renewal</h3>
        <p>
          Stripe takes the first payment when you subscribe. Your plan then renews automatically at the same price, and
          Stripe charges the same payment method, until you cancel.
        </p>
        <h3>Renewal reminders</h3>
        <p>
          We will email you a reminder at least every six months on the monthly plan, and twice before each renewal on
          the yearly plan. Reminder dates: <Placeholder name="Reminder Timing" />
        </p>
        <h3>Access</h3>
        <p>
          Pro unlocks in the browser you use at checkout. The capshock_pro cookie keeps it unlocked for 30 days. If you
          lose access, email <Placeholder name="Contact Email" /> and include the email address you used at checkout. We
          will send a link to that address to restore Pro.
        </p>
      </Section>
      <Section title="How to cancel">
        <p>
          You can cancel at any time without giving a reason. Cancel online at{" "}
          <Placeholder name="Online Cancellation Link" />, or email <Placeholder name="Contact Email" /> and include the
          email address you used at checkout. You can write from any address.
        </p>
        <p>
          Cancelling stops the next renewal. You keep Pro until the end of the month or year you have paid for. We will
          confirm the end date to your checkout email address, within 24 hours if you cancel online or three working
          days if you email us.
        </p>
      </Section>
      <Section title="Your 14-day right to cancel">
        <p>
          You have a 14-day cooling-off period after you subscribe. Cancel within it and you get a full refund. If you
          subscribe on 1 March, the last day is 15 March.
        </p>
        <p>The yearly plan gives you another 14 days, with the same full refund, each time it renews.</p>
        <h3>Immediate access</h3>
        <p>
          Pro is a digital service that starts as soon as Stripe confirms your payment, so you can use it during the 14
          days. You keep your right to cancel when you do. We do not ask you to give it up, and we do not deduct
          anything for the days you used.
        </p>
        <h3>How to use this right</h3>
        <p>
          Before the 14 days end, tell us clearly that you want to cancel and get a refund. Use either route in "How to
          cancel". You can copy this wording, but you do not have to:
        </p>
        <blockquote>
          I want to cancel my CapShock Pro subscription within the 14-day period. My name is [name]. I subscribed on
          [date] with this email address: [email].
        </blockquote>
        <p>
          Pro access ends when you cancel. We will refund the payment method you used within 14 days of your
          cancellation.
        </p>
        <h3>The law</h3>
        <p>
          For subscriptions started on or after 1 January 2027, this right comes from the Digital Markets, Competition
          and Consumers Act 2024 and the Consumer Subscription Contracts (Cancellation and Information) Regulations
          2026. For earlier subscriptions, it comes from the Consumer Contracts (Information, Cancellation and
          Additional Charges) Regulations 2013.
        </p>
      </Section>
      <Section title="Refunds after 14 days">
        <p>
          After the 14 days, we do not refund the rest of a month or year you have already paid for, unless the law
          gives you a right to a refund.
        </p>
        <p>
          The Consumer Rights Act 2015 says digital content must be as described, fit for purpose and of satisfactory
          quality, and services must be provided with reasonable care and skill. If Pro falls short, email{" "}
          <Placeholder name="Contact Email" />. You may be entitled to a fix, a price reduction or a refund.
        </p>
      </Section>
      <Section title="Fair use">
        <p>
          Do not disrupt the site, bypass the Pro access checks or share your Pro access. If you do, we may suspend your
          access. We will email you the reason.
        </p>
      </Section>
      <Section title="Our responsibility to you">
        <p>
          We are responsible for losses you suffer that are a foreseeable result of our breaking these terms or failing
          to use reasonable care and skill. CapShock Pro is sold for personal use, so we are not responsible for
          business losses.
        </p>
        <p>
          Nothing in these terms limits your legal rights as a consumer, or our liability for fraud or for death or
          personal injury caused by our negligence.
        </p>
      </Section>
      <Section title="Complaints and disputes">
        <p>
          Email <Placeholder name="Contact Email" /> and we will try to put things right.
        </p>
        <p>
          These terms are governed by the law of{" "}
          <Placeholder name="Governing Law Jurisdiction (e.g. England and Wales)" />. You can bring a claim in the
          courts of the part of the UK where you live. If you live in Scotland or Northern Ireland, you also keep any
          consumer protection that the law there gives you and a contract cannot remove.
        </p>
      </Section>
      <Section title="Changes to these terms">
        <p>
          We will post changes here and update the date at the top. If a change affects a plan you are paying for, we
          will email you first so you can cancel before it applies.
        </p>
      </Section>
    </>,
  );
}

export const legalPages = new Map([
  [privacy.path, privacyHtml],
  [terms.path, termsHtml],
]);
