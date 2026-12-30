using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Truckroll.Data.Seed;

// Usage: dotnet run --project tools/Truckroll.DemoExport -- <output.json> [yyyy-MM-dd]
//
// Every date is written relative to the day of the export, so the browser can lay the company out
// around the visitor's own today: days as whole days from today, moments as minutes from today's
// local midnight. Ids are assigned here (MySQL assigns them on insert in the real app).
if (args.Length < 1)
{
    Console.Error.WriteLine("Usage: Truckroll.DemoExport <output.json> [yyyy-MM-dd]");
    return 1;
}

var today = args.Length > 1
    ? DateOnly.ParseExact(args[1], "yyyy-MM-dd", CultureInfo.InvariantCulture)
    : DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, DemoDataGenerator.LocalZone).Date);
var data = new DemoDataGenerator(DemoSeeder.DefaultSeed, today).Generate();

int? Day(DateOnly? day) => day is { } d ? d.DayNumber - today.DayNumber : null;
int? Minute(DateTimeOffset? moment)
{
    if (moment is not { } at)
    {
        return null;
    }

    var local = TimeZoneInfo.ConvertTime(at, DemoDataGenerator.LocalZone).DateTime;
    return ((DateOnly.FromDateTime(local).DayNumber - today.DayNumber) * 24 * 60) + (local.Hour * 60) + local.Minute;
}

// Ids in the order the generator made things, starting at 1, the way the database hands them out.
Dictionary<T, int> Number<T>(IEnumerable<T> items) where T : class =>
    items.Distinct().Select((item, i) => (item, i)).ToDictionary(x => x.item, x => x.i + 1);

var branches = Number(data.Branches);
var technicians = Number(data.Technicians);
var customers = Number(data.Customers);
var properties = Number(data.Customers.SelectMany(c => c.Properties));
var equipment = Number(data.Customers.SelectMany(c => c.Properties).SelectMany(p => p.Equipment));
var jobs = Number(data.Jobs);

// One header and plain rows per table: thousands of jobs without repeating every field name.
object Table<T>(IEnumerable<T> items, string fields, Func<T, object?[]> row) =>
    new { fields = fields.Split(' '), rows = items.Select(row).ToList() };

var company = new
{
    exportedFor = today,
    branches = Table(data.Branches, "id code name city phone latitude longitude",
        b => [branches[b], b.Code, b.Name, b.City, b.Phone, b.Latitude, b.Longitude]),
    technicians = Table(data.Technicians, "id branchId firstName lastName skills certifications color active",
        t => [technicians[t], branches[t.Branch], t.FirstName, t.LastName, t.Skills, t.Certifications, t.Color, t.IsActive]),
    customers = Table(data.Customers, "id branchId firstName lastName email phone source createdAt plan membershipStatus startedOn renewsOn monthlyPrice",
        c => [customers[c], branches[c.Branch], c.FirstName, c.LastName, c.Email, c.Phone, c.Source, Minute(c.CreatedAt),
            c.Membership?.Plan, c.Membership?.Status, Day(c.Membership?.StartedOn), Day(c.Membership?.RenewsOn), c.Membership?.MonthlyPrice]),
    properties = Table(data.Customers.SelectMany(c => c.Properties.Select(p => (c, p))), "id customerId street city postalCode latitude longitude kind yearBuilt accessNotes",
        x => [properties[x.p], customers[x.c], x.p.Street, x.p.City, x.p.PostalCode, Math.Round(x.p.Latitude, 5), Math.Round(x.p.Longitude, 5), x.p.Kind, x.p.YearBuilt, x.p.AccessNotes]),
    equipment = Table(data.Customers.SelectMany(c => c.Properties).SelectMany(p => p.Equipment.Select(e => (p, e))), "id propertyId kind brand model serialNumber installedOn warrantyExpiresOn installedByUs",
        x => [equipment[x.e], properties[x.p], x.e.Kind, x.e.Brand, x.e.Model, x.e.SerialNumber, Day(x.e.InstalledOn), Day(x.e.WarrantyExpiresOn), x.e.InstalledByUs]),
    jobs = Table(data.Jobs, "id number branchId customerId propertyId equipmentId type priority status requiredSkill requiredCertification windowStart windowEnd estimatedMinutes technicianId summary resolution invoiceTotal firstTimeFix createdAt dispatchedAt completedAt",
        j => [jobs[j], j.Number, branches[j.Branch], customers[j.Customer], properties[j.Property], j.Equipment is null ? null : equipment[j.Equipment],
            j.Type, j.Priority, j.Status, j.RequiredSkill, j.RequiredCertification, Minute(j.WindowStart), Minute(j.WindowEnd), j.EstimatedMinutes,
            j.Technician is null ? null : technicians[j.Technician], j.Summary, j.Resolution, j.InvoiceTotal, j.FirstTimeFix,
            Minute(j.CreatedAt), Minute(j.DispatchedAt), Minute(j.CompletedAt)]),
    notes = Table(data.Jobs.SelectMany(j => j.Notes.Select(n => (j, n))), "jobId author source body createdAt",
        x => [jobs[x.j], x.n.Author, x.n.Source, x.n.Body, Minute(x.n.CreatedAt)]),
    manuals = Table(data.Documents.Where(d => d.AppliesToModel is not null && d.Kind == Truckroll.Data.Domain.DocumentKind.Manual), "code prefix",
        d => [d.Code, d.AppliesToModel]),
    calls = Table(data.Calls, "id branchId receivedAt transcript",
        c => [data.Calls.IndexOf(c) + 1, branches[c.Branch], Minute(c.ReceivedAt), c.Transcript]),
};

var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    Converters = { new JsonStringEnumConverter() },
};
await File.WriteAllTextAsync(args[0], JsonSerializer.Serialize(company, options));
Console.WriteLine($"{data.Jobs.Count} jobs, {data.Customers.Count} customers, {data.Calls.Count} calls for {today:yyyy-MM-dd}: {new FileInfo(args[0]).Length / 1024} KB");
return 0;
