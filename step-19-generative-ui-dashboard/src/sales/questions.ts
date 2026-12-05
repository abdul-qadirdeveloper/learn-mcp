/**
 * The business questions answer_business_question can answer. Each one is a
 * fixed SQL query written here, by us, with placeholders for the values:
 *   $1 is always the caller's company (from the verified token, never the model)
 *   $2 is the row limit, for the questions that list things.
 * The model only picks a question's NAME from this list. It never sends SQL,
 * so it can't read another company's rows or change anything.
 */
export type Question = {
  /** One line for the model: what the answer contains. */
  summary: string;
  /** True when the query uses $2, the row limit. */
  usesLimit: boolean;
  /**
   * Step 19: what each column of the answer is, in the query's order, so one
   * results TABLE widget can show every question (names match the SQL aliases).
   */
  columns: readonly ResultColumn[];
  sql: string;
};

/** How a column is shown: text, a count, a plain number, US dollars or a date. */
export type ColumnKind = "text" | "count" | "number" | "money" | "date";
export type ResultColumn = { name: string; label: string; kind: ColumnKind };

const col = (name: string, label: string, kind: ColumnKind): ResultColumn => ({ name, label, kind });

// Every query joins on BOTH org_id and the id, and filters on org_id = $1, so
// it only ever sees one company's rows.
export const QUESTIONS = {
  // Step 17: monthly revenue, top products and top customers were here too.
  // They duplicated get_sales_summary (the same numbers, shown as a chart), so
  // they moved there: one tool per answer (evals/tool-review.md, row 1).
  revenue_by_category: {
    summary: "Revenue and units sold per product category.",
    usesLimit: false,
    columns: [col("category", "Category", "text"), col("units", "Units", "count"), col("revenue", "Revenue", "money")],
    sql: `
      select c.name as category,
             sum(oi.quantity)::int                              as units,
             round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue
      from order_items oi
      join products p   on p.org_id = oi.org_id and p.product_id = oi.product_id
      join categories c on c.org_id = p.org_id  and c.category_id = p.category_id
      where oi.org_id = $1
      group by c.name
      order by revenue desc`,
  },
  revenue_by_city: {
    summary: "Revenue, customers and orders per customer city (each customer's current city).",
    usesLimit: true,
    columns: [col("city", "City", "text"), col("customers", "Customers", "count"), col("orders", "Orders", "count"), col("revenue", "Revenue", "money")],
    sql: `
      select cu.city,
             count(distinct cu.customer_id)::int                as customers,
             count(distinct o.order_number)::int                 as orders,
             round(sum(oi.quantity * oi.unit_price), 2)::float8  as revenue
      from customers cu
      join orders o       on o.org_id = cu.org_id and o.customer_id = cu.customer_id
      join order_items oi on oi.org_id = o.org_id and oi.order_number = o.order_number
      where cu.org_id = $1
      group by cu.city
      order by revenue desc
      limit $2`,
  },
  average_order_value: {
    summary: "Number of orders, total revenue, and the average, smallest and largest order total.",
    usesLimit: false,
    columns: [col("orders", "Orders", "count"), col("revenue", "Revenue", "money"), col("average_order", "Average order", "money"), col("smallest_order", "Smallest order", "money"), col("largest_order", "Largest order", "money")],
    sql: `
      with totals as (
        select oi.order_number, sum(oi.quantity * oi.unit_price) as total
        from order_items oi
        where oi.org_id = $1
        group by oi.order_number
      )
      select count(*)::int                    as orders,
             round(sum(total), 2)::float8     as revenue,
             round(avg(total), 2)::float8     as average_order,
             round(min(total), 2)::float8     as smallest_order,
             round(max(total), 2)::float8     as largest_order
      from totals`,
  },
  customer_order_history: {
    summary: "Each customer's number of orders and first and last order dates, least recent buyers first (useful to spot customers who stopped ordering).",
    usesLimit: true,
    columns: [col("customer", "Customer", "text"), col("city", "City", "text"), col("orders", "Orders", "count"), col("first_order", "First order", "date"), col("last_order", "Last order", "date")],
    sql: `
      select cu.name as customer, cu.city,
             count(o.order_number)::int              as orders,
             to_char(min(o.order_date), 'YYYY-MM-DD') as first_order,
             to_char(max(o.order_date), 'YYYY-MM-DD') as last_order
      from customers cu
      left join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
      where cu.org_id = $1
      group by cu.name, cu.city
      order by max(o.order_date) nulls first, customer
      limit $2`,
  },
  products_never_sold: {
    summary: "Products in the catalog that have no sales yet.",
    usesLimit: true,
    columns: [col("product", "Product", "text"), col("category", "Category", "text"), col("list_price", "List price", "money")],
    sql: `
      select p.name as product, c.name as category, p.list_price::float8 as list_price
      from products p
      join categories c on c.org_id = p.org_id and c.category_id = p.category_id
      where p.org_id = $1
        and not exists (
          select 1 from order_items oi where oi.org_id = p.org_id and oi.product_id = p.product_id)
      order by p.name
      limit $2`,
  },
  price_changes: {
    summary: "Products that were sold at a price different from today's list price, with the lowest and highest price paid.",
    usesLimit: true,
    columns: [col("product", "Product", "text"), col("list_price", "List price", "money"), col("lowest_paid", "Lowest paid", "money"), col("highest_paid", "Highest paid", "money"), col("lines_at_another_price", "Lines at another price", "count")],
    sql: `
      select p.name as product, p.list_price::float8 as list_price,
             min(oi.unit_price)::float8 as lowest_paid,
             max(oi.unit_price)::float8 as highest_paid,
             count(*) filter (where oi.unit_price <> p.list_price)::int as lines_at_another_price
      from products p
      join order_items oi on oi.org_id = p.org_id and oi.product_id = p.product_id
      where p.org_id = $1
      group by p.name, p.list_price
      having count(*) filter (where oi.unit_price <> p.list_price) > 0
      order by p.name
      limit $2`,
  },
  largest_orders: {
    summary: "The biggest orders by total, with date, customer and number of products.",
    usesLimit: true,
    columns: [col("order_number", "Order", "text"), col("order_date", "Date", "date"), col("customer", "Customer", "text"), col("products", "Products", "count"), col("total", "Total", "money")],
    sql: `
      select o.order_number, to_char(o.order_date, 'YYYY-MM-DD') as order_date, cu.name as customer,
             count(oi.product_id)::int                           as products,
             round(sum(oi.quantity * oi.unit_price), 2)::float8  as total
      from orders o
      join customers cu   on cu.org_id = o.org_id and cu.customer_id = o.customer_id
      join order_items oi on oi.org_id = o.org_id and oi.order_number = o.order_number
      where o.org_id = $1
      group by o.order_number, o.order_date, cu.name
      order by total desc, o.order_number
      limit $2`,
  },
} satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];
