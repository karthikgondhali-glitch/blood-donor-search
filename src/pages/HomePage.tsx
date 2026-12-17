import { useState } from 'react';
import { ArrowRight, HeartHandshake, Search, ShieldCheck } from 'lucide-react';
import { BLOOD_GROUPS, getBloodCompatibility, type BloodGroup } from '../lib/bloodRules';

export interface PlatformStats {
  totalDonors: number;
  availableDonors: number;
  bloodGroupsSupported: number;
}

interface HomePageProps {
  stats: PlatformStats | null;
  statsError: string | null;
  onNavigate: (to: string) => void;
}

const HERO_IMAGE_PATH = '/src/assets/images/hero_blood_donation_1796653770839.jpg';

export function HomePage({ stats, statsError, onNavigate }: HomePageProps) {
  const [quickBloodGroup, setQuickBloodGroup] = useState('');
  const [quickCity, setQuickCity] = useState('');
  const [selectedCompatibility, setSelectedCompatibility] = useState<BloodGroup>('O-');
  const [imageFailed, setImageFailed] = useState(false);

  const compatibility = getBloodCompatibility(selectedCompatibility);

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (quickBloodGroup) params.set('blood_group', quickBloodGroup);
    if (quickCity.trim()) params.set('city', quickCity.trim());
    const qs = params.toString();
    onNavigate(qs ? `/search?${qs}` : '/search');
  };

  return (
    <div>
      {/* Hero Section */}
      <section className="bg-gradient-to-br from-[#FFF1F2] via-white to-rose-50/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            {/* Left Content Column */}
            <div className="lg:col-span-6 flex flex-col justify-center">
              <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.85rem] font-bold text-gray-900 leading-[1.14] tracking-tight [text-wrap:balance]">
                Your Blood Can Be Their Miracle. Register to Donate Today.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-gray-600 leading-relaxed max-w-xl">
                Every donation makes a difference. Join our network of heroes and help connect blood donors with people in need.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  href="/register/donor"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/register/donor');
                  }}
                  className="inline-flex items-center justify-center px-7 py-3.5 text-sm sm:text-base font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors shadow-sm whitespace-nowrap shrink-0"
                >
                  Become a Donor
                </a>
                <a
                  href="/search"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/search');
                  }}
                  className="inline-flex items-center justify-center px-7 py-3.5 text-sm sm:text-base font-semibold text-[#9F1239] bg-white border-2 border-[#9F1239] rounded-full hover:bg-[#FFF1F2] transition-colors whitespace-nowrap shrink-0"
                >
                  Find Blood
                </a>
              </div>

              <p className="mt-6 text-sm text-gray-600">
                Looking to access donor contact details?{' '}
                <a
                  href="/register/searcher"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/register/searcher');
                  }}
                  className="font-semibold text-[#9F1239] hover:underline"
                >
                  Register as Search User
                </a>
              </p>
            </div>

            {/* Right Visual Column */}
            <div className="lg:col-span-6 flex">
              <div className="w-full rounded-2xl overflow-hidden shadow-md border border-rose-100 bg-[#FFF1F2] min-h-[280px] lg:min-h-[390px]">
                {!imageFailed ? (
                  <img
                    src={HERO_IMAGE_PATH}
                    alt="Voluntary blood donors seated comfortably in a clean modern clinic attended by a nurse"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="w-full h-full object-cover object-center"
                  />
                ) : (
                  <div className="w-full h-full min-h-[300px] flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#FFF1F2] to-rose-100">
                    <HeartHandshake className="w-12 h-12 text-[#9F1239] mb-3" />
                    <p className="font-display font-semibold text-lg text-gray-900">
                      Voluntary Blood Donation Network
                    </p>
                    <p className="mt-1 text-sm text-gray-600 max-w-xs">
                      Connecting registered donors directly with patients across cities.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Horizontal Statistics Bar (Dynamic SQLite Values) */}
      <section aria-label="Platform statistics" className="bg-gradient-to-r from-[#9F1239] via-[#BE123C] to-[#DC2626] text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {statsError ? (
            <p className="text-center text-sm text-rose-100">{statsError}</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 text-center divide-y sm:divide-y-0 sm:divide-x divide-white/20">
              <div className="pt-2 sm:pt-0">
                <p className="font-display text-3xl sm:text-4xl font-bold tabular-nums" data-testid="stat-total-donors">
                  {stats ? stats.totalDonors : '—'}
                </p>
                <p className="mt-1 text-sm font-medium text-rose-100">Registered Donors</p>
              </div>
              <div className="pt-4 sm:pt-0">
                <p className="font-display text-3xl sm:text-4xl font-bold tabular-nums" data-testid="stat-available-donors">
                  {stats ? stats.availableDonors : '—'}
                </p>
                <p className="mt-1 text-sm font-medium text-rose-100">Available Donors</p>
              </div>
              <div className="pt-4 sm:pt-0">
                <p className="font-display text-3xl sm:text-4xl font-bold tabular-nums" data-testid="stat-blood-groups">
                  {stats ? stats.bloodGroupsSupported : 8}
                </p>
                <p className="mt-1 text-sm font-medium text-rose-100">Blood Groups Supported</p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Immediate Donor Search / Urgent Support Section (No Fake Urgent Requests) */}
      <section id="urgent-requests" className="py-16 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
              Find Available Donors Quickly
            </h2>
            <p className="mt-3 text-gray-600 leading-relaxed">
              Search our live donor registry by blood group and city to locate volunteers currently marked as available, or post a hospital request on the Urgent Request board for immediate donor matching.
            </p>
          </div>

          <form
            onSubmit={handleQuickSearch}
            className="mt-8 bg-[#FFF1F2]/60 border border-rose-100 rounded-2xl p-6 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-4">
              <label htmlFor="home-blood-group" className="block text-sm font-semibold text-gray-800 mb-1.5">
                Blood Group
              </label>
              <select
                id="home-blood-group"
                value={quickBloodGroup}
                onChange={(e) => setQuickBloodGroup(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-900 focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              >
                <option value="">All Blood Groups</option>
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-5">
              <label htmlFor="home-city" className="block text-sm font-semibold text-gray-800 mb-1.5">
                City Name
              </label>
              <input
                id="home-city"
                type="text"
                value={quickCity}
                onChange={(e) => setQuickCity(e.target.value)}
                placeholder="e.g., Bengaluru, Patna"
                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-900 focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-lg hover:bg-[#881337] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Search className="w-4 h-4" />
                <span>Search Donors</span>
              </button>
            </div>
          </form>

          {/* Direct Blood Group Shortcuts */}
          <div className="mt-8">
            <p className="text-sm font-medium text-gray-700 mb-3">Quick filter by blood group:</p>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-3">
              {BLOOD_GROUPS.map((bg) => (
                <a
                  key={bg}
                  href={`/search?blood_group=${encodeURIComponent(bg)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(`/search?blood_group=${encodeURIComponent(bg)}`);
                  }}
                  className="flex items-center justify-center py-3 px-2 rounded-xl border border-rose-200 bg-white text-[#9F1239] font-display font-bold text-base hover:bg-[#9F1239] hover:text-white hover:border-[#9F1239] transition-colors shadow-2xs"
                >
                  {bg}
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* About / How It Works Section */}
      <section id="about" className="py-16 bg-[#FFF1F2]/70 border-y border-rose-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
              How LifeShare BloodConnect Works
            </h2>
            <p className="mt-3 text-gray-600">
              A direct, privacy-conscious workflow connecting voluntary blood donors and search users.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white rounded-2xl p-7 border border-rose-100 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mb-5">
                  <HeartHandshake className="w-5 h-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-gray-900">
                  01. Register as a Donor
                </h3>
                <p className="mt-2.5 text-sm text-gray-600 leading-relaxed">
                  Create your donor profile with your blood group, city, and phone number. Toggle your availability anytime from your dashboard.
                </p>
              </div>
              <a
                href="/register/donor"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/register/donor');
                }}
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[#9F1239] hover:underline"
              >
                <span>Register as Donor</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>

            <div className="bg-white rounded-2xl p-7 border border-rose-100 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mb-5">
                  <Search className="w-5 h-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-gray-900">
                  02. Search by Blood Group & City
                </h3>
                <p className="mt-2.5 text-sm text-gray-600 leading-relaxed">
                  Filter registered donors by exact ABO/Rh blood group and city name to find compatible volunteers nearby.
                </p>
              </div>
              <a
                href="/search"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/search');
                }}
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[#9F1239] hover:underline"
              >
                <span>Open Donor Search</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>

            <div className="bg-white rounded-2xl p-7 border border-rose-100 shadow-xs flex flex-col justify-between">
              <div>
                <div className="w-11 h-11 rounded-xl bg-[#FFF1F2] text-[#9F1239] flex items-center justify-center mb-5">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-gray-900">
                  03. Protected Contact Access
                </h3>
                <p className="mt-2.5 text-sm text-gray-600 leading-relaxed">
                  Donor phone numbers and emails are visible only to authenticated users, protecting volunteer privacy while enabling fast outreach.
                </p>
              </div>
              <a
                href="/register/searcher"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/register/searcher');
                }}
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[#9F1239] hover:underline"
              >
                <span>Create Search Account</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Campaigns & Compatibility Guide */}
      <section id="campaigns" className="py-16 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
                Blood Compatibility & Donor Readiness
              </h2>
              <p className="mt-3 text-gray-600 leading-relaxed">
                Select a blood group to inspect red blood cell compatibility before searching for donors. Keeping your availability status updated helps patients reach ready volunteers first.
              </p>
              <div className="mt-6">
                <a
                  href="/register/donor"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/register/donor');
                  }}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors"
                >
                  <span>Join the Donor Network</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-gray-200 rounded-2xl p-6 shadow-xs">
              <div className="flex flex-wrap gap-1.5 p-1 bg-gray-100 rounded-xl" role="tablist" aria-label="Blood group compatibility selector">
                {BLOOD_GROUPS.map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    role="tab"
                    aria-selected={selectedCompatibility === bg}
                    onClick={() => setSelectedCompatibility(bg)}
                    className={`flex-1 min-w-[3rem] py-2 px-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                      selectedCompatibility === bg
                        ? 'bg-[#9F1239] text-white shadow-2xs'
                        : 'text-gray-700 hover:text-[#9F1239] hover:bg-white'
                    }`}
                  >
                    {bg}
                  </button>
                ))}
              </div>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="p-4 rounded-xl bg-[#FFF1F2]/70 border border-rose-100">
                  <p className="text-xs font-semibold text-[#9F1239]">Can Donate Red Cells To</p>
                  <p className="mt-2 font-display text-lg font-bold text-gray-900">
                    {compatibility.canDonateTo.join(' · ')}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-gray-50 border border-gray-200">
                  <p className="text-xs font-semibold text-gray-700">Can Receive Red Cells From</p>
                  <p className="mt-2 font-display text-lg font-bold text-gray-900">
                    {compatibility.canReceiveFrom.join(' · ')}
                  </p>
                </div>
              </div>

              <p className="mt-4 text-sm text-gray-600">{compatibility.note}</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
